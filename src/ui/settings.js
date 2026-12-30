import { node, button, choice } from "./dom.js";
import { backup, readBackup } from "../services/backup.js";

export function createSettings({
  document,
  state,
  player,
  storage,
  library,
  panels,
  searchUI,
  render,
  save,
}) {
  const get = (id) => document.getElementById(id);
  const media = document.defaultView?.matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    if (!document.documentElement) return;
    const { theme, motion } = state.prefs;
    const dark = theme === "dark" || (theme === "system" && media.matches);
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.classList.toggle("still", !motion);
    document.querySelector('meta[name="theme-color"]').content = dark ? "#151518" : "#fafafa";
  }
  media?.addEventListener?.("change", apply);
  function exportData() {
    const a = node("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(backup(state))], { type: "application/json" }));
    a.download = "sur-personal.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  async function importData(file) {
    if (!file) return;
    try {
      const data = readBackup(JSON.parse(await file.text()), state);
      if (!confirm("Replace preferences, playlists, favourites, lyrics and listening data with this backup?"))
        return;
      player.pause();
      await storage.importPersonal(data);
      for (const t of data.tracks)
        Object.assign(
          state.tracks.find((item) => item.id === t.id),
          t,
        );
      Object.assign(state, data.profile, {
        playlists: data.playlists,
        view: "all",
        listening: { seconds: 0, counted: false },
      });
      render();
      save();
      open();
    } catch (error) {
      alert("Restore failed. " + error.message);
    }
  }
  function open() {
    const prefs = state.prefs;
    function row(name, control) {
      const label = node("label", name, "line");
      label.append(control);
      return label;
    }
    function toggle(name, key) {
      const box = node("input");
      box.type = "checkbox";
      box.checked = prefs[key];
      box.onchange = () => {
        prefs[key] = box.checked;
        render();
      };
      return row(name, box);
    }
    function select(name, key, values) {
      return row(
        name,
        choice(
          values,
          prefs[key],
          (value) => {
            prefs[key] = key === "fade" ? Number(value) : value;
            render();
          },
          name,
        ),
      );
    }
    function clear(stats) {
      if (!confirm(stats ? "Reset all listening statistics and Replay?" : "Clear previously played songs?"))
        return;
      if (stats) {
        state.stats = {};
        state.sessions = [];
        state.listening = { seconds: 0, counted: false };
      } else state.history = [];
      render();
      save();
    }
    function timer(value) {
      if (value === "custom") value = prompt("Minutes (1–1440)");
      if (value === "end" || value === "0" || (Number(value) >= 1 && Number(value) <= 1440))
        player.sleep(value === "end" ? value : Number(value));
      open();
    }
    const file = node("input");
    file.type = "file";
    file.accept = ".json";
    file.onchange = () => importData(file.files[0]);
    const volume = node("input");
    volume.type = "range";
    volume.max = 1;
    volume.step = 0.01;
    volume.value = player.volume;
    volume.oninput = () => {
      player.volume = Number(volume.value);
      save();
    };
    const time =
      player.deadline === "end"
        ? "End of song"
        : player.deadline
          ? new Date(player.deadline).toLocaleTimeString()
          : "Off";
    panels.show(
      "Settings",
      node("h3", "Playback"),
      row("Volume", volume),
      select(
        "Crossfade",
        "fade",
        [0, 1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => [n, n ? n + " s" : "Off"]),
      ),
      node(
        "p",
        "Crossfade and preloading are available in foreground desktop Chromium on non-touch devices. Mobile playback uses standard audio.",
      ),
      toggle("Gapless where supported", "gapless"),
      toggle("Restore previous session", "resume"),
      button("Shuffle · " + (state.shuffled ? "On" : "Off"), () => {
        player.toggleShuffle();
        open();
      }),
      button("Repeat · " + ["Off", "All", "One"][state.repeat], () => {
        player.cycleRepeat();
        open();
      }),
      button("Playback history", panels.queue),
      row(
        "Sleep · " + time,
        choice(
          [
            ["", "Set timer"],
            ...[5, 10, 15, 30, 45, 60].map((n) => [n, n + " minutes"]),
            ["end", "End of song"],
            ["custom", "Custom"],
            ["0", "Cancel timer"],
          ],
          "",
          timer,
          "Sleep timer",
        ),
      ),
      node("h3", "Appearance"),
      select("Theme", "theme", [
        ["system", "System"],
        ["light", "Light"],
        ["dark", "Dark"],
      ]),
      toggle("Dynamic background", "artwork"),
      toggle("Animations", "motion"),
      node("h3", "Library"),
      node(
        "p",
        get("storage").textContent + " · Duplicates are identified by name, size and modification date.",
      ),
      row(
        "Default sort",
        choice(
          [...get("sort").options].map((o) => [o.value, o.text]),
          state.sort,
          (sort) => library.setCollection({ sort }),
          "Default sort",
        ),
      ),
      toggle("Skip duplicate files", "duplicates"),
      toggle("Read embedded tags", "tags"),
      button("Refresh metadata", async (e) => {
        e.target.disabled = true;
        await library.rescan();
        e.target.disabled = false;
      }),
      node("h3", "Privacy"),
      toggle("Record listening history and Replay", "history"),
      button("Clear playback history", () => clear(false)),
      button("Clear searches", searchUI.clearHistory),
      button("Reset statistics", () => clear(true)),
      node("p", "Personal backups exclude audio. Reimport matching MP3s first."),
      button("Export personal data", exportData),
      button("Import personal data", () => file.click()),
      node("h3", "About"),
      node("p", "SUR · Pocket Music 2.0 · Local MP3 player with optional YouTube search."),
    );
  }
  get("settings").onclick = open;
  return {
    apply,
    dispose() {
      get("settings").onclick = null;
      media?.removeEventListener?.("change", apply);
    },
  };
}
