// Portable personal data. Match re-imported files by fingerprint. No audio bytes.
export function backup(s) {
  const tracks = s.tracks.map(({ id, fingerprint, favourite, pinned, lyrics }) => ({
    id,
    fingerprint,
    favourite,
    pinned,
    lyrics,
  }));
  const { prefs, recent, bookmarks, sessions, history, playlists, sort, descending, repeat, shuffled } = s;
  return {
    format: "sur-1",
    tracks,
    prefs,
    recent,
    bookmarks,
    sessions,
    history,
    playlists,
    sort,
    descending,
    repeat,
    shuffled,
  };
}

export function readBackup(data, state) {
  const check = (value) => {
    if (!value) throw Error("Invalid SUR backup.");
  };
  const string = (x) => typeof x === "string";
  check(data.format === "sur-1" && Array.isArray(data.tracks));
  const files = new Map();
  for (const t of state.tracks) {
    if (!files.has(t.fingerprint)) files.set(t.fingerprint, []);
    files.get(t.fingerprint).push(t);
  }
  const ids = new Map(),
    tracks = [];
  for (const t of data.tracks) {
    const matches = files.get(t.fingerprint);
    const local = matches?.splice(
      Math.max(
        0,
        matches.findIndex((item) => item.id === t.id),
      ),
      1,
    )[0];
    if (!local) throw Error("Import all matching MP3s before restoring this backup.");
    ids.set(t.id, local.id);
    check(t.lyrics === undefined || string(t.lyrics));
    tracks.push({ ...local, favourite: !!t.favourite, pinned: !!t.pinned, lyrics: t.lyrics });
  }
  const remap = (list) => list.map((id) => ids.get(id)).filter(Boolean);
  const playlists = data.playlists.map((p) => {
    check(
      string(p.id) &&
        string(p.name) &&
        (!p.folder || string(p.folder)) &&
        (!p.description || string(p.description)),
    );
    check(!p.art || /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(p.art));
    return { ...p, tracks: [...new Set(remap(p.tracks))] };
  });
  const stats = {},
    sessions = data.sessions.map((event) => {
      const id = ids.get(event.id) || "removed";
      check(
        Number.isFinite(event.time) &&
          Math.abs(event.time) < 8e15 &&
          Number.isFinite(event.seconds) &&
          event.seconds >= 0 &&
          Number.isSafeInteger(event.plays) &&
          event.plays >= 0,
      );
      const stat = (stats[id] ??= { plays: 0, last: 0 });
      stat.plays += event.plays;
      if (event.plays) stat.last = Math.max(stat.last, event.time);
      return { ...event, id };
    });
  const { prefs, recent, bookmarks, sort, descending, repeat, shuffled } = data;
  for (const key of Object.keys(state.prefs)) check(typeof prefs[key] === typeof state.prefs[key]);
  check(
    ["system", "light", "dark"].includes(prefs.theme) &&
      [0, 1, 2, 3, 4, 5, 6, 8, 10, 12].includes(prefs.fade),
  );
  check(
    [0, 1, 2].includes(repeat) &&
      ["title", "artist", "album", "custom", "new", "last", "duration", "plays"].includes(sort),
  );
  check(
    recent.local.every(string) &&
      recent.online.every(string) &&
      bookmarks.every((x) => string(x) && /^[\w-]{11}$/.test(x)),
  );
  return {
    tracks,
    playlists,
    profile: {
      prefs,
      recent,
      bookmarks,
      sessions,
      history: remap(data.history),
      stats,
      sort,
      descending: !!descending,
      repeat,
      shuffled: !!shuffled,
    },
  };
}
