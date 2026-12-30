const keys = [
  "recent",
  "bookmarks",
  "prefs",
  "stats",
  "sessions",
  "view",
  "sort",
  "descending",
  "shuffled",
  "repeat",
  "history",
];

export function snapshot(state, player) {
  const profile = Object.fromEntries(keys.map((key) => [key, state[key]]));
  if (state.prefs.resume)
    Object.assign(profile, {
      listening: state.listening,
      queue: state.queue,
      queueIndex: state.queueIndex,
      order: [...state.order],
      current: state.current,
      position: player.element.currentTime,
      volume: player.volume,
    });
  return profile;
}

export function restore(state, profile, audio, player) {
  const available = new Set(state.tracks.map((t) => t.id));
  profile.prefs = { ...state.prefs, ...profile.prefs };
  for (const key of keys) if (profile[key] !== undefined) state[key] = profile[key];
  state.history = state.history.filter((id) => available.has(id));
  if (!state.prefs.resume) return;
  if (profile.listening) state.listening = profile.listening;
  state.queue = (profile.queue || []).filter((id) => available.has(id));
  state.order = new Map(profile.order);
  if (Number.isFinite(profile.volume)) audio.volume = profile.volume;
  if (available.has(profile.current)) {
    player.restore(profile.current, profile.position);
    if (profile.queueIndex === -1) state.queueIndex = -1;
  }
}
