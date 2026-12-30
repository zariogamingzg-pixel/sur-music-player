// Foreground desktop enhancement. A prepared source is adopted only after
// play() succeeds. Mobile and background sessions retain the original player.
export function createTransitions({ state, storage, URL, adopt }) {
  const doc = globalThis.document;
  const enabled =
    !!globalThis.Audio &&
    /Chrome\//.test(globalThis.navigator?.userAgent || "") &&
    !/Mobile|Android/.test(navigator.userAgent) &&
    !navigator.maxTouchPoints;
  let prepared, fading, timer, failed;
  function release(deck) {
    deck.audio.pause();
    deck.audio.removeAttribute("src");
    deck.audio.load();
    URL.revokeObjectURL(deck.url);
  }
  function cancel() {
    if (prepared) release(prepared);
    prepared = null;
    if (fading) {
      clearInterval(timer);
      fading.incoming.volume = fading.volume;
      release(fading);
      fading = null;
    }
  }
  function hidden() {
    if (doc.hidden) cancel();
  }
  if (enabled) doc.addEventListener("visibilitychange", hidden);
  function check(audio, ending = false) {
    if (!enabled || doc.hidden || fading || audio.seeking || (!ending && audio.paused)) return false;
    const id = state.queue[state.queueIndex + 1];
    const remaining = audio.duration - audio.currentTime;
    const fade = Math.min(state.prefs.fade, audio.duration / 3);
    if (!id || state.repeat === 2 || (!fade && !state.prefs.gapless) || !(remaining <= fade + 4))
      return false;
    if (prepared && prepared.id !== id) cancel();
    if (!prepared) {
      const blob = storage.peekAudio(id);
      if (!blob || ending || failed === audio.src) return false;
      const next = new Audio();
      const url = URL.createObjectURL(blob);
      next.preload = "auto";
      next.src = url;
      prepared = { id, audio: next, url };
    }
    const deck = prepared;
    if (deck.pending) return true;
    if (deck.audio.readyState < 3 || !(remaining <= Math.min(fade, deck.audio.duration / 3) || ending))
      return false;
    const volume = audio.volume;
    deck.pending = true;
    deck.audio.volume = ending ? volume : 0;
    deck.audio
      .play()
      .then(() => {
        if (deck !== prepared) return;
        prepared = null;
        if (id !== state.queue[state.queueIndex + 1] || state.repeat === 2) {
          release(deck);
          if (audio.ended) audio.dispatchEvent(new Event("ended"));
          return;
        }
        const outgoing = adopt(deck);
        fading = { audio, url: outgoing, incoming: deck.audio, volume };
        if (ending || audio.ended || remaining <= 0) return cancel();
        timer = setInterval(() => {
          if (audio.ended || deck.audio.paused || deck.audio.currentTime >= remaining) return cancel();
          const ratio = deck.audio.currentTime / remaining;
          deck.audio.volume = volume * ratio;
          audio.volume = volume * (1 - ratio);
        }, 30);
      })
      .catch(() => {
        if (deck !== prepared) return;
        failed = audio.src;
        cancel();
        if (audio.ended) audio.dispatchEvent(new Event("ended"));
      });
    return true;
  }
  return {
    check,
    cancel,
    get volume() {
      return fading?.volume;
    },
    dispose() {
      cancel();
      if (enabled) doc.removeEventListener("visibilitychange", hidden);
    },
  };
}
