export const smart = {
  pinned: "Pinned",
  local: "On this device",
  recent: "Recently added",
  played: "Recently played",
  most: "Most played",
  never: "Never played",
  forgotten: "Forgotten favourites",
  month: "Unplayed in 30 days",
  quarter: "Unplayed in 90 days",
  top25: "Top 25",
  top100: "Top 100",
};
export const groups = { album: "Albums", artist: "Artists", genre: "Genres" };
export function group(track, key) {
  return track[key] || "Unknown " + key;
}

export function selectVisibleTracks(state) {
  const { view, stats = {} } = state;
  const playlist = state.playlists.find((p) => p.id === view);
  const order = new Map(playlist?.tracks.map((id, i) => [id, i]));
  const query = state.search.toLowerCase();
  const last = (t) => stats[t.id]?.last || 0;
  const count = (t) => stats[t.id]?.plays || 0;
  const now = Date.now();
  const visible = state.tracks.filter((t) => {
    if (![t.title, t.artist, t.album, t.genre, t.albumArtist].join(" ").toLowerCase().includes(query))
      return false;
    if (playlist) return order.has(t.id);
    const days = (now - (last(t) || t.added)) / 86400000;
    switch (view) {
      case "all":
      case "local":
      case "recent":
        return true;
      case "favourites":
        return t.favourite;
      case "pinned":
        return t.pinned;
      case "never":
        return !count(t);
      case "forgotten":
        return t.favourite && days >= 30;
      case "month":
        return days >= 30;
      case "quarter":
        return days >= 90;
      case "played":
      case "most":
      case "top25":
      case "top100":
        return count(t) > 0;
      default:
        return Object.keys(groups).some((k) => view === k + ":" + group(t, k));
    }
  });
  const sort =
    { recent: "new", played: "last", most: "plays", top25: "plays", top100: "plays" }[view] || state.sort;
  const value = (t) => {
    switch (sort) {
      case "new":
        return -t.added;
      case "last":
        return -last(t);
      case "plays":
        return -count(t);
      case "duration":
        return t.duration || 0;
      case "custom":
        return order.get(t.id) ?? (parseInt(t.number) || 0);
      default:
        return t[sort] || "";
    }
  };
  visible.sort((a, b) => {
    const x = value(a),
      y = value(b);
    return (typeof x === "number" ? x - y : x.localeCompare(y)) || a.title.localeCompare(b.title);
  });
  const list = visible.slice(0, { top25: 25, top100: 100, recent: 50 }[view] || visible.length);
  return state.descending ? list.reverse() : list;
}
