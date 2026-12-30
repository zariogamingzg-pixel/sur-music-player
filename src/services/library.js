import { createID, fileFingerprint, trackFromFile } from "../utils/format.js";

import { metadata, duration } from "./metadata.js";
import { selectVisibleTracks } from "./collections.js";
export { selectVisibleTracks };

/** Library and playlist operations. Storage commits precede in-memory changes. */
export function createLibrary({ state, storage, notify, onChange, restore, onRemoved }) {
  let ready;
  let pendingMutation = Promise.resolve();

  // Playlist creation, membership and deletion all write the same setting.
  // Serialize those mutations so one pending snapshot cannot overwrite another.
  function mutate(operation) {
    const result = pendingMutation.then(operation);
    pendingMutation = result.catch(() => {});
    return result;
  }

  function initialize() {
    if (ready) return ready;
    ready = (async () => {
      try {
        await storage.open();
        const saved = await storage.loadLibrary();
        state.tracks = saved.tracks;
        state.playlists = saved.playlists;
        if (saved.profile) restore(saved.profile);
        state.libraryLoaded = true;
        onChange();
      } catch {
        state.libraryError = true;
        notify(
          "This browser could not open offline storage. Open the site in Safari with normal browsing enabled.",
          true,
        );
        onChange();
      }
    })();
    return ready;
  }

  async function importFiles(files) {
    if (state.importing || !files.length) return;
    state.importing = true;
    onChange();
    let added = 0;
    let duplicates = 0;
    let skipped = 0;
    let failed = 0;
    let failureMessage = "";
    try {
      await initialize();
      if (!state.libraryLoaded) {
        notify("Music storage is unavailable. Reload the page and try again.", true);
        return;
      }
      const known = new Set(state.tracks.map((track) => track.fingerprint));
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!/\.mp3$/i.test(file.name)) {
          skipped++;
          continue;
        }
        if (state.prefs.duplicates && known.has(fileFingerprint(file))) {
          duplicates++;
          continue;
        }
        notify(`Saving ${i + 1} of ${files.length}: ${file.name}`);
        const track = trackFromFile(file);
        try {
          if (!file.size) throw new Error("This file is empty. Download the MP3 to your device first.");
          // Keep a Blob rather than reading the whole file into an ArrayBuffer;
          // iOS Files providers may stall that read and large files waste RAM.
          const blob = new Blob([file], { type: "audio/mpeg" });
          if (state.prefs.tags) Object.assign(track, await metadata(blob));
          const seconds = await duration(blob);
          if (seconds) track.duration = seconds;
          await storage.saveImport(track, blob);
          state.tracks.push(track);
          known.add(track.fingerprint);
          added++;
        } catch (error) {
          failed++;
          failureMessage =
            error.name === "QuotaExceededError"
              ? "Storage is full. Free device space before importing more music."
              : `Could not save ${file.name}. ${error.message || "Check that it is downloaded in Files."}`;
          break;
        }
      }
    } catch (error) {
      failed++;
      failureMessage = `Import failed: ${error.message || "Reload and try again."}`;
    } finally {
      state.importing = false;
      onChange();
      if (state.libraryLoaded) {
        notify(
          `${added} imported${duplicates ? `, ${duplicates} already in your library` : ""}${skipped ? `, ${skipped} non-MP3 files skipped` : ""}.${failed ? ` ${failureMessage}` : ""}`,
          !!failed,
        );
      }
    }
  }

  return {
    initialize,
    importFiles,
    getVisible: () => selectVisibleTracks(state),
    setCollection(values) {
      if (values.view && values.view !== state.view) {
        const custom = state.playlists.some((p) => p.id === values.view) || values.view.startsWith("album:");
        if (custom) state.sort = "custom";
        else if (state.sort === "custom") state.sort = "title";
        state.descending = false;
      }
      for (const key of ["view", "search", "sort", "descending"]) {
        if (values[key] !== undefined) state[key] = values[key];
      }
      onChange();
    },
    async rescan() {
      for (const track of [...state.tracks]) {
        const blob = storage.peekAudio(track.id);
        const fields = state.prefs.tags ? await metadata(blob) : {};
        const seconds = await duration(blob);
        if (seconds) fields.duration = seconds;
        await this.updateTrack(track.id, fields, false);
      }
      onChange();
      notify("Library refreshed.");
    },
    updateTrack(id, change, refresh = true) {
      return mutate(async () => {
        const track = state.tracks.find((item) => item.id === id);
        if (!track) return;
        const updated = { ...track, ...(typeof change === "function" ? change(track) : change) };
        try {
          await storage.saveTrack(updated);
          Object.assign(track, updated);
          if (refresh) onChange();
          return true;
        } catch {
          notify("Could not save favourite or metadata. Check device storage.", true);
          return false;
        }
      });
    },
    toggleFavourite(id) {
      return this.updateTrack(id, (t) => ({ favourite: !t.favourite }));
    },
    editPlaylist(id, change) {
      return mutate(async () => {
        const index = state.playlists.findIndex((p) => p.id === id);
        if (index < 0) return;
        const list = [...state.playlists];
        const source = list[index];
        const changed = change({ ...source, tracks: [...source.tracks] });
        if (!changed) list.splice(index, 1);
        else {
          changed.tracks = [...new Set(changed.tracks)];
          if (changed.id !== id) list.push(changed);
          else list[index] = changed;
        }
        try {
          await storage.savePlaylists(list);
          state.playlists = list;
          if (!changed && state.view === id) state.view = "all";
          onChange();
          return true;
        } catch {
          notify("Could not save playlist.", true);
          return false;
        }
      });
    },
    async createPlaylist(name) {
      name = name.trim();
      if (!name || state.savingPlaylist) return null;
      state.savingPlaylist = true;
      try {
        // An open connection does not mean saved playlists have loaded yet.
        // Wait before building the snapshot written back to settings.
        await initialize();
        if (!state.libraryLoaded) return null;
        return await mutate(async () => {
          const playlist = { id: createID(), name, tracks: [] };
          try {
            await storage.savePlaylists([...state.playlists, playlist]);
            state.playlists.push(playlist);
            state.view = playlist.id;
            state.sort = "custom";
            onChange();
            notify("Playlist created. Use the List menu beside any song to add or remove it.");
            return playlist;
          } catch {
            notify("Could not save playlist.", true);
            return null;
          }
        });
      } finally {
        state.savingPlaylist = false;
      }
    },
    togglePlaylistTrack(playlistID, trackID) {
      return mutate(async () => {
        const playlist = state.playlists.find((item) => item.id === playlistID);
        if (!playlist || !state.tracks.some((track) => track.id === trackID)) return;
        const present = playlist.tracks.includes(trackID);
        const updated = state.playlists.map((item) =>
          item.id === playlistID
            ? {
                ...item,
                tracks: present ? item.tracks.filter((id) => id !== trackID) : [...item.tracks, trackID],
              }
            : item,
        );
        try {
          await storage.savePlaylists(updated);
          state.playlists = updated;
          notify(`${present ? "Removed from" : "Added to"} ${playlist.name}.`);
          onChange();
        } catch {
          notify("Could not save playlist.", true);
        }
      });
    },
    removeTrack(id) {
      return mutate(async () => {
        const updated = state.playlists.map((playlist) => ({
          ...playlist,
          tracks: playlist.tracks.filter((trackID) => trackID !== id),
        }));
        try {
          await storage.removeTrack(id, updated);
          state.tracks = state.tracks.filter((track) => track.id !== id);
          state.playlists = updated;
          onRemoved(id);
          onChange();
          notify("Removed the player’s copy. Your original in Files is unchanged.");
        } catch {
          notify("Could not remove this song. Please try again.", true);
        }
      });
    },
  };
}
