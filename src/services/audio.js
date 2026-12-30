import { createQueue } from "./queue.js";
import { createTransitions } from "./transitions.js";
import { createListening } from "./listening.js";
/** Owns the active audio element, object URLs and playback command ordering.
 * UI is notified through callbacks; collection selection is supplied explicitly.
 */
export function createAudioPlayer({
  audio,
  state,
  storage,
  mediaSession,
  getVisible,
  URL = globalThis.URL,
  notify = () => {},
  onChange = () => {},
  onTrack = () => {},
  onPlayback = () => {},
  onBuffering = () => {},
  save = () => {},
  beforePlay = () => {},
  onProgress = () => {},
}) {
  let listening = createListening(state, audio);
  let sleepTimer,
    deadline = 0;
  function sleep(value) {
    transitions.cancel();
    clearTimeout(sleepTimer);
    deadline = value === "end" ? "end" : value ? Date.now() + value * 60000 : 0;
    if (value && value !== "end")
      sleepTimer = setTimeout(() => {
        sleep(0);
        pause();
      }, value * 60000);
  }
  let lastSave = 0;
  let requested = false;
  let restorePosition = 0;
  let currentURL = null;
  let playRequest = 0;
  let playbackCommand = 0;
  let disposed = false;
  const listeners = [];

  const queue = createQueue({
    state,
    storage,
    getVisible,
    playTrack,
    onChange,
    notify,
    disposed: () => disposed,
    restart() {
      listening.reset();
      audio.currentTime = 0;
      return resume();
    },
  });
  const { next, setQueue } = queue;

  function remember() {
    if (
      !audio.error &&
      state.prefs.history &&
      state.current &&
      state.tracks.some((item) => item.id === state.current)
    ) {
      state.history.push(state.current);
      if (state.history.length > 200) state.history.shift();
    }
  }

  const transitions = createTransitions({
    state,
    storage,
    URL,
    adopt(deck) {
      const old = currentURL;
      listening.stop();
      for (const [event, fn] of listeners) audio.removeEventListener(event, fn);
      remember();
      audio = deck.audio;
      currentURL = deck.url;
      state.current = deck.id;
      state.queueIndex++;
      for (const [event, fn] of listeners) audio.addEventListener(event, fn);
      listening = createListening(state, audio);
      listening.reset();
      listening.start();
      const track = state.tracks.find((t) => t.id === deck.id);
      onTrack(track);
      mediaSession.setTrack(track);
      syncPlayback(true);
      onChange();
      return old;
    },
  });

  function listen(event, handler) {
    audio.addEventListener(event, handler);
    listeners.push([event, handler]);
  }

  function syncPlayback(playing) {
    onPlayback(playing);
    mediaSession.setPlayback(playing, state.current, audio);
  }

  async function resume() {
    const command = ++playbackCommand;
    if (disposed || !state.current || !audio.getAttribute("src")) {
      syncPlayback(false);
      return false;
    }
    requested = true;
    if (audio.ended) listening.reset();
    beforePlay();
    mediaSession.prepareAudioSession();
    try {
      // Keep play() in the control action, without a database or other await.
      await audio.play();
      if (command !== playbackCommand) return false;
      return !audio.paused;
    } catch (error) {
      if (command !== playbackCommand || error.name === "AbortError") return false;
      syncPlayback(false);
      notify("Could not resume audio. Open Sur and tap Play to try again.", true);
      return false;
    }
  }

  function pause() {
    transitions.cancel();
    requested = false;
    ++playRequest;
    state.pendingTrack = null;
    ++playbackCommand;
    listening.stop();
    audio.pause();
    save();
    syncPlayback(false);
  }

  function releaseSource() {
    restorePosition = 0;
    audio.removeAttribute("src");
    audio.load();
    if (currentURL) URL.revokeObjectURL(currentURL);
    currentURL = null;
  }

  async function playTrack(id, source, previous = false) {
    if (disposed) return;
    transitions.cancel();
    const request = ++playRequest;
    state.pendingTrack = id;
    try {
      const track = state.tracks.find((item) => item.id === id);
      if (!track) return;
      const blob = source || (await storage.getAudio(id));
      if (request !== playRequest || !state.tracks.some((item) => item.id === id)) return;
      if (!blob) {
        notify("This audio file is missing. Remove it and import the original again.", true);
        if (state.queueIndex + 1 < state.queue.length) return next();
        return;
      }
      listening.stop();
      listening.reset();
      if (previous) state.history.pop();
      else if (state.current !== id) remember();
      audio.pause();
      releaseSource();
      state.current = id;
      currentURL = URL.createObjectURL(blob);
      audio.src = currentURL;
      onTrack(track);
      mediaSession.setTrack(track);
      const playing = resume();
      onChange();
      if ((await playing) && request === playRequest) notify("Playing from your offline library.");
    } catch (error) {
      if (request !== playRequest || error.name === "AbortError") return;
      notify("Playback did not start. Tap Play to try again. Check that the file is a playable MP3.", true);
    } finally {
      if (request === playRequest) state.pendingTrack = null;
    }
  }

  async function toggle() {
    if (state.pendingTrack) {
      pause();
      return;
    }
    if (!state.current) {
      if (state.queue.length) {
        state.queueIndex = 0;
        return playTrack(state.queue[0], storage.peekAudio?.(state.queue[0]));
      }
      const visible = getVisible();
      const list = visible.length ? visible : state.tracks;
      if (list.length) {
        setQueue(
          list.map((track) => track.id),
          list[0].id,
        );
        await playTrack(list[0].id, storage.peekAudio?.(list[0].id));
      }
      return;
    }
    if (audio.paused) await resume();
    else pause();
  }

  function seekTo(value) {
    transitions.cancel();
    if (Number.isFinite(value) && Number.isFinite(audio.duration)) {
      listening.sample();
      audio.currentTime = Math.max(0, Math.min(value, audio.duration));
      listening.baseline();
      mediaSession.updatePosition(audio);
    }
  }

  function progress() {
    if (deadline && Date.now() >= deadline) {
      sleep(0);
      pause();
    }
    if (requested && !state.pendingTrack && deadline !== "end") transitions.check(audio);
    if (listening.sample()) {
      save();
      onChange();
    }
    if (Date.now() - lastSave > 5000) {
      save();
      lastSave = Date.now();
    }
    onProgress({ currentTime: audio.currentTime, duration: audio.duration });
    mediaSession.updatePosition(audio);
  }

  // A play request alone does not establish audible output. Wait for playing.
  listen("playing", () => {
    if (audio.ended) return;
    listening.start();
    syncPlayback(true);
  });
  for (const event of ["pause", "emptied"]) {
    listen(event, () => {
      listening.stop();
      syncPlayback(false);
      save();
    });
  }
  listen("waiting", () => {
    listening.stop();
    onBuffering();
  });
  listen("seeked", () => {
    listening.baseline();
    mediaSession.updatePosition(audio);
    save();
  });
  listen("ratechange", () => mediaSession.updatePosition(audio));
  listen("loadedmetadata", () => {
    if (restorePosition) seekTo(restorePosition);
    restorePosition = 0;
    progress();
  });
  listen("timeupdate", progress);
  listen("ended", () => {
    syncPlayback(false);
    listening.stop();
    if (deadline === "end") {
      sleep(0);
      return pause();
    }
    if (requested && !transitions.check(audio, true)) return next(1, true);
  });
  listen("error", () => {
    syncPlayback(false);
    listening.stop();
    if (audio.getAttribute("src")) {
      notify("This file could not be played. Try another MP3 or re-import the original.", true);
      if (state.queueIndex + 1 < state.queue.length && requested) return next();
    }
  });

  const player = {
    get element() {
      return audio;
    },
    get volume() {
      return transitions.volume ?? audio.volume;
    },
    set volume(value) {
      transitions.cancel();
      audio.volume = value;
    },
    sleep,
    get deadline() {
      return deadline;
    },
    restore(id, position) {
      const blob = storage.peekAudio(id);
      if (!blob) return;
      const track = state.tracks.find((t) => t.id === id);
      state.current = id;
      state.queueIndex = state.queue.indexOf(id);
      currentURL = URL.createObjectURL(blob);
      audio.src = currentURL;
      requested = false;
      restorePosition = position || 0;
      if (restorePosition) audio.currentTime = restorePosition;
      onTrack(track);
      mediaSession.setTrack(track);
      syncPlayback(false);
    },
    ...queue,
    playTrack,
    resume,
    pause,
    toggle,
    seekTo,
    select(id, ids) {
      setQueue(ids, id);
      return playTrack(id, storage.peekAudio?.(id));
    },
    seekPercent(percent) {
      if (Number.isFinite(audio.duration)) seekTo((Number(percent) / 100) * audio.duration);
    },
    removeTrack(id) {
      transitions.cancel();
      if (state.pendingTrack === id) pause();
      const removedIndex = state.queue.indexOf(id);
      if (state.current === id) {
        pause();
        releaseSource();
        state.current = null;
        onTrack(null);
        mediaSession.clear();
      }
      state.queue = state.queue.filter((item) => item !== id);
      state.order.delete(id);
      state.history = state.history.filter((item) => item !== id);
      state.queueIndex = state.current ? state.queue.indexOf(state.current) : Math.max(-1, removedIndex - 1);
    },
    dispose() {
      if (disposed) return;
      sleep(0);
      transitions.dispose();
      disposed = true;
      pause();
      releaseSource();
      state.current = null;
      for (const [event, handler] of listeners) audio.removeEventListener(event, handler);
      mediaSession.dispose();
    },
  };
  mediaSession.bind(player);
  return player;
}
