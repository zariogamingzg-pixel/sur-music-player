import { node, choice } from "./dom.js";
import { summarize } from "../services/listening.js";
import { formatTime } from "../utils/format.js";

export function replay(state, show, period = "year") {
  const filter = choice(
    [
      ["today", "Today"],
      ["7", "Last 7 days"],
      ["30", "Last 30 days"],
      ["month", "This month"],
      ["year", "This year"],
      ["all", "All time"],
    ],
    period,
    (x) => replay(state, show, x),
    "Replay period",
  );
  const { charts, seconds, plays, unique, longest } = summarize(state.sessions, state.tracks, period);
  const body = node("div");
  const title = period === "year" ? "SUR Replay " + new Date().getFullYear() : "SUR Replay";
  show(title, filter, body);
  if (!seconds) return body.append(node("p", "No listening recorded for this period."));
  const total = node("div", undefined, "total");
  total.append(
    node(
      "strong",
      Math.floor(seconds / 3600) +
        "h " +
        Math.floor((seconds % 3600) / 60) +
        "m " +
        Math.floor(seconds % 60) +
        "s",
    ),
    node("div", plays + " plays · " + unique + " unique songs"),
    node("div", "Longest streak · " + longest + " days"),
  );
  body.append(total);
  const milestone = [10000, 5000, 1000, 500, 100, 50, 10, 1].find((n) => plays >= n);
  if (milestone) body.append(node("p", "Milestone reached · " + milestone + " plays"));
  for (const [title, map] of Object.entries(charts)) {
    const timed = ["Daily", "Weekly", "Monthly", "Annual"].includes(title);
    const ranked = [...map].sort((a, b) => b[1] - a[1]);
    if (!ranked.length) continue;
    const max = ranked[0][1];
    if (title === "Daily") body.append(node("p", "Record day · " + ranked[0][0] + " · " + formatTime(max)));
    body.append(node("h3", title + (timed || title === "Hours" ? " · min:sec" : " · plays")));
    const rows = timed ? [...map].sort(([a], [b]) => b.localeCompare(a)).slice(0, 31) : ranked.slice(0, 5);
    for (const [label, n] of rows) {
      const bar = node("div", undefined, "bar");
      bar.style.setProperty("--width", (n / max) * 100 + "%");
      bar.append(node("span", label), node("strong", timed || title === "Hours" ? formatTime(n) : n));
      body.append(bar);
    }
  }
}
