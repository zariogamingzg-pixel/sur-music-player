import { createSettings } from "./ui/settings.js";
import { createNow } from "./ui/now.js";
import { replay } from "./ui/replay.js";
import { snapshot, restore } from "./services/session.js";
import { createSearchUI } from "./ui/search.js";
import { createPanels } from "./ui/panels.js";
import { createAppState } from "./core/app-state.js";
import { createDatabase } from "./services/database.js";
import { createAudioPlayer } from "./services/audio.js";
import { createLibrary } from "./services/library.js";
import { createMediaSession } from "./services/media-session.js";
import { createOfflineService } from "./services/offline.js";
import { createLibraryUI } from "./ui/library.js";
import { createPlayerUI } from "./ui/player.js";
import { createNotifications } from "./ui/notifications.js";

/** Composition root. One app instance owns its services and can be disposed.
 * Browser dependencies may be supplied by tests without global monkey-patching.
 */
export function createApp({
  document = globalThis.document,
  navigator = globalThis.navigator,
  indexedDB = globalThis.indexedDB,
  location = globalThis.location,
  URL = globalThis.URL,
  MediaMetadata = globalThis.MediaMetadata,
  MessageChannel = globalThis.MessageChannel,
  timers = globalThis,
} = {}) {
  const state = createAppState();
  state.search = document.getElementById("search").value;
  state.sort = document.getElementById("sort").value;
  const notify = createNotifications(document);
  const storage = createDatabase({
    indexedDB,
    timers,
    onBlocked: () => notify("Close other Sur tabs, then reload to finish opening your library.", true),
  });
  const playerUI = createPlayerUI(document, state);
  let libraryUI, searchUI, now, settings;
  const audio = document.getElementById("audio");
  let saveTimer,
    active = false;
  function schedule() {
    if (!active || disposed) return;
    timers.clearTimeout(saveTimer);
    saveTimer = timers.setTimeout(save, 250);
  }
  function save() {
    if (!state.libraryLoaded || disposed) return;
    timers.clearTimeout(saveTimer);
    return storage
      .saveProfile(snapshot(state, player))
      .catch(() => notify("Could not save personal data.", true));
  }
  let disposed = false;
  const render = () => {
    if (disposed) return;
    libraryUI?.render();
    playerUI.render();
    now?.render();
    settings?.apply();
    schedule();
  };
  const library = createLibrary({
    state,
    storage,
    notify,
    onChange: render,
    restore: (profile) => restore(state, profile, audio, player),
    onRemoved: (id) => player.removeTrack(id),
  });
  const player = createAudioPlayer({
    audio,
    save: schedule,
    state,
    storage,
    URL,
    mediaSession: createMediaSession({ navigator, MediaMetadata, location, URL }),
    getVisible: library.getVisible,
    notify,
    onChange: render,
    beforePlay: () => searchUI.stop(),
    onTrack: playerUI.setTrack,
    onPlayback: playerUI.setPlayback,
    onBuffering: playerUI.setBuffering,
    onProgress: (data) => {
      playerUI.setProgress(data);
      now?.progress(data.currentTime);
    },
  });

  searchUI = createSearchUI(document, state, library, player, save);
  const panels = createPanels({
    document,
    state,
    library,
    player,
    searchUI,
    trackTools: (track) => libraryUI.trackTools(track),
  });
  settings = createSettings({ document, state, player, storage, library, panels, searchUI, render, save });
  now = createNow({ document, state, player, library, panels, searchUI });
  document.getElementById("replay").onclick = () => replay(state, panels.show);
  libraryUI = createLibraryUI(document, state, library, player, { ...panels, search: searchUI.search });
  const offline = createOfflineService({ navigator, MessageChannel, timers, notify });
  libraryUI.bind();
  playerUI.bind(player);
  document.getElementById("keep").onclick = offline.keepOffline;
  render();
  const hidden = () => {
    if (document.hidden) save();
  };
  document.addEventListener?.("visibilitychange", hidden);
  document.defaultView?.addEventListener("pagehide", save);
  const ready = library.initialize();
  ready.then(() => {
    if (disposed) storage.close();
    else {
      active = true;
      searchUI.history();
      return offline.register();
    }
  });

  return {
    state,
    storage,
    library,
    player,
    offline,
    ready,
    dispose() {
      if (disposed) return;
      save();
      disposed = true;
      document.removeEventListener?.("visibilitychange", hidden);
      document.defaultView?.removeEventListener("pagehide", save);
      searchUI.dispose();
      settings.dispose();
      now.dispose();
      document.getElementById("replay").onclick = null;
      panels.dispose();
      player.dispose();
      libraryUI.dispose();
      playerUI.dispose();
      offline.dispose();
      document.getElementById("keep").onclick = null;
      storage.close();
    },
  };
}
