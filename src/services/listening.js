export function createListening(state, audio, clock = Date.now) {
  let position = 0,
    time = 0,
    active = false;
  function baseline() {
    position = audio.currentTime;
    time = clock();
  }
  function sample() {
    const now = clock();
    const elapsed = (now - time) / 1000;
    const progress = (audio.currentTime - position) / (audio.playbackRate || 1);
    baseline();
    if (
      !active ||
      !state.current ||
      !state.prefs.history ||
      audio.seeking ||
      progress <= 0 ||
      elapsed <= 0 ||
      progress > elapsed + 0.35
    )
      return false;
    const seconds = progress;
    const id = state.current;
    const session = state.listening;
    session.seconds += seconds;
    const threshold =
      Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(30, audio.duration / 2) : 30;
    const qualified = !session.counted && session.seconds >= threshold;
    const stat = (state.stats[id] ??= { plays: 0, last: 0 });
    if (qualified) {
      session.counted = true;
      stat.plays++;
      stat.last = now;
    }
    // Compact adjacent samples for the same song into hourly buckets.
    let bucket = state.sessions.at(-1);
    if (bucket?.id !== id || Math.floor(bucket.time / 3600000) !== Math.floor(now / 3600000)) {
      bucket = { id, time: now, seconds: 0, plays: 0 };
      state.sessions.push(bucket);
    }
    bucket.seconds += seconds;
    bucket.time = now;
    if (qualified) bucket.plays++;
    return qualified;
  }
  return {
    sample,
    baseline,
    start() {
      baseline();
      active = true;
    },
    stop() {
      sample();
      active = false;
    },
    reset() {
      baseline();
      state.listening = { seconds: 0, counted: false };
    },
  };
}

export function summarize(events, tracks, filter, now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (filter === "all") start.setTime(0);
  if (filter === "7" || filter === "30") start.setDate(start.getDate() - Number(filter) + 1);
  if (filter === "month") start.setDate(1);
  if (filter === "year") start.setMonth(0, 1);
  const index = new Map(tracks.map((t) => [t.id, t]));
  const charts = Object.fromEntries(
    ["Songs", "Artists", "Albums", "Genres", "Hours", "Daily", "Weekly", "Monthly", "Annual"].map((k) => [
      k,
      new Map(),
    ]),
  );
  let seconds = 0,
    plays = 0;
  const unique = new Set();
  const date = (d) =>
    [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(
      "-",
    );
  for (const event of events) {
    const d = new Date(event.time);
    if (d < start || d > now) continue;
    seconds += event.seconds;
    plays += event.plays;
    const t = index.get(event.id);
    function add(chart, key, n = event.seconds) {
      const map = charts[chart];
      map.set(key, (map.get(key) || 0) + n);
    }
    if (event.plays) {
      unique.add(event.id);
      add("Songs", t ? t.title + " · " + t.artist : "Removed song", event.plays);
      add("Artists", t?.artist || "Unknown", event.plays);
      add("Albums", t?.album || "Unknown", event.plays);
      add("Genres", t?.genre || "Unknown", event.plays);
    }
    add("Hours", d.getHours() + ":00");
    add("Daily", date(d));
    add("Monthly", date(d).slice(0, 7));
    add("Annual", String(d.getFullYear()));
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    add("Weekly", date(d));
  }
  let longest = 0,
    streak = 0,
    previous = 0;
  for (const day of [...charts.Daily.keys()].sort()) {
    const time = Date.parse(day);
    streak = time - previous === 86400000 ? streak + 1 : 1;
    longest = Math.max(longest, streak);
    previous = time;
  }
  return { charts, seconds, plays, unique: unique.size, longest };
}
