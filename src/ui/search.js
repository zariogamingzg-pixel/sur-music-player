import { createSearch, createVideo, videoID, playerError } from "../services/youtube.js";
import { node, button } from "./dom.js";

// A short spoken clip for an opt-in comparison using the same official player.
const checkVideo = { id: "jNQXAC9IVRw", title: "Playback check · Me at the zoo" };

export function createSearchUI(document, state, library, player, save) {
  const get = (id) => document.getElementById(id);
  const input = get("search"),
    results = get("youtube"),
    recent = get("recent");
  const api = createSearch(),
    video = createVideo(player),
    modal = get("video");
  const matches = new Map();
  const unavailable = new Set();
  let timer,
    revision = 0,
    source = "local";
  function stop() {
    video.stop();
    if (modal.open) modal.close();
  }
  modal.oncancel = stop;
  const hide = () => {
    if (document.hidden) stop();
  };
  document.addEventListener?.("visibilitychange", hide);
  function checkButton() {
    return button("Test YouTube playback", () => showVideo(checkVideo.id, true));
  }
  function showVideo(id, checking = false, manual = false) {
    const { title, row } = checking ? checkVideo : matches.get(id);
    const frame = node("div"),
      message = node("p", "Loading YouTube player…");
    message.setAttribute("role", "status");
    const controls = button(manual ? "Retry automatic playback" : "Try manual playback", () =>
      showVideo(id, checking, !manual),
    );
    controls.hidden = !manual;
    const bar = node("div", undefined, "video-bar");
    const dismiss = button("×", stop, "close-video");
    dismiss.setAttribute("aria-label", "Close video");
    dismiss.title = "Close video";
    bar.append(
      button("Back to results", stop),
      button("Back to library", () => {
        stop();
        switchTo("local");
      }),
      dismiss,
    );
    modal.replaceChildren(bar, node("h3", title), message, controls, frame);
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    video.open(
      id,
      frame,
      (code) => {
        video.stop();
        frame.remove();
        controls.remove();
        message.textContent = playerError(code);
        if (checking) {
          message.textContent =
            "Playback check failed on " + document.location.host + ". " + message.textContent;
          modal.append(
            node(
              "p",
              "Try the same check in a Chrome Guest window. If it works there, the difference is specific to your Chrome profile.",
            ),
          );
        }
        if (!checking && [2, 100, 101, 150].includes(code)) {
          unavailable.add(id);
          row.classList.add("unavailable");
        }
        const retry = button("Retry video", () => showVideo(id, checking));
        modal.append(retry);
        if (!checking && id !== checkVideo.id) modal.append(checkButton());
        const others = [...matches.values()].filter((item) => item.id !== id && !unavailable.has(item.id));
        if (!checking && others.length && code !== 153) {
          modal.append(
            node(
              "h3",
              input.value.trim() ? "Other results for “" + input.value.trim() + "”" : "Other bookmarks",
            ),
          );
          for (const item of others.slice(0, 4)) {
            const option = button(item.title, () => showVideo(item.id), "alternative");
            if (item.channel) option.append(node("small", item.channel));
            modal.append(option);
          }
        }
        retry.focus({ preventScroll: true });
        modal.scrollTop = 0;
      },
      (text, stalled = false) => {
        controls.hidden = !manual && !stalled;
        if (!text) {
          unavailable.delete(id);
          row?.classList.remove("unavailable");
        }
        message.textContent = text;
      },
      () => {
        if (checking) message.textContent = "Playback started. YouTube can play this test video inside SUR.";
      },
      manual,
    );
  }
  function card({ id, title, image, duration, channel }) {
    const url = "https://www.youtube.com/watch?v=" + id;
    const row = node("article", undefined, "result");
    const decoded = node("textarea");
    // Decode only entities from the API. Escape literal markup first.
    decoded.innerHTML = (title || "").replaceAll("<", "&lt;");
    const label = decoded.value || "YouTube · " + id;
    matches.set(id, { id, title: label, channel, row });
    if (unavailable.has(id)) row.classList.add("unavailable");
    const main = button("", () => showVideo(id), "video-title");
    const info = node("span", undefined, "video-info");
    const parts = duration?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    const time =
      parts && duration !== "PT0S"
        ? [parts[1], parts[2] || "0", parts[3] || "0"]
            .filter(Boolean)
            .map((n, i) => (i ? n.padStart(2, "0") : n))
            .join(":")
        : "";
    info.append(node("strong", label), node("small", [channel, time].filter(Boolean).join(" · ")));
    main.append(info);
    if (image) {
      const img = node("img");
      img.alt = "";
      img.loading = "lazy";
      img.src = image;
      main.prepend(img);
    }
    const saved = () => state.bookmarks.includes(id);
    const bookmark = button(saved() ? "Unsave" : "Bookmark", () => {
      if (saved()) {
        if (!confirm("Remove bookmark?")) return;
        state.bookmarks = state.bookmarks.filter((key) => key !== id);
      } else state.bookmarks.push(id);
      bookmark.textContent = saved() ? "Unsave" : "Bookmark";
      save();
      if (!input.value.trim()) search("");
    });
    row.append(
      main,
      bookmark,
      button("Share", async () => {
        try {
          if (navigator.share) await navigator.share({ url });
          else {
            await navigator.clipboard.writeText(url);
            alert("Link copied");
          }
        } catch (error) {
          if (error.name !== "AbortError") prompt("Copy link", url);
        }
      }),
    );
    return row;
  }
  function history() {
    recent.replaceChildren();
    if (!state.recent[source].length || input.value) return;
    recent.append(
      node("small", "Recent"),
      ...state.recent[source].map((q) =>
        button(q, () => {
          input.value = q;
          search(q);
        }),
      ),
      button("Clear history", clearHistory),
    );
  }
  function clearHistory() {
    if (!confirm("Clear all search history?")) return;
    clearTimeout(timer);
    if (source === "online") switchTo(source, "");
    state.recent = { local: [], online: [] };
    save();
    history();
  }
  function search(value) {
    const token = ++revision,
      q = value.trim();
    api.cancel();
    clearTimeout(timer);
    if (source === "local") library.setCollection({ search: value });
    history();
    matches.clear();
    unavailable.clear();
    results.replaceChildren();
    if (!q) {
      if (source === "online")
        results.append(
          node("p", "Search by song or artist, or paste a YouTube video URL to play it here."),
          checkButton(),
          node("h3", "Bookmarks"),
          ...state.bookmarks.map((id) => card({ id })),
        );
      return;
    }
    const message = document.createElement("p");
    message.className = "status";
    message.textContent = "Searching…";
    message.setAttribute("role", "status");
    if (source === "online") {
      const id = videoID(q);
      if (id) {
        results.append(card({ id, title: "Play video in SUR" }));
        return;
      }
      results.append(message);
    }
    async function load(page) {
      message.textContent = "Searching…";
      try {
        if (q.length > 150) throw Error("Enter a shorter search or a valid YouTube video URL.");
        const { items, next } = await api.query(q, page);
        if (token !== revision) return;
        message.textContent = items.length ? "" : "No music videos found.";
        results.append(...items.filter((item) => !matches.has(item.id)).map(card));
        if (next)
          results.append(
            button("Load more", (event) => {
              event.target.remove();
              load(next);
            }),
          );
      } catch (error) {
        if (token !== revision) return;
        message.textContent =
          error instanceof TypeError ? "Can’t reach YouTube search. Check your connection." : error.message;
        message.append(button("Retry", () => load(page)));
      }
    }
    timer = setTimeout(() => {
      state.recent[source] = [q, ...state.recent[source].filter((item) => item !== q)].slice(0, 12);
      save();
      if (source === "online") load();
    }, 600);
  }
  function switchTo(next, value) {
    source = next;
    const online = next === "online";
    get("collection").hidden = get("start-shuffle").hidden = online;
    get("section-title").textContent = online ? "YouTube" : "Library";
    get("section-label").textContent = online ? "ONLINE" : "ON THIS DEVICE";
    get("count").hidden = get("import").hidden = online;
    get("intro").hidden = online || !!state.tracks.length;
    results.hidden = !online;
    for (const id of ["local", "online"]) {
      get(id).classList.toggle("active", id === next);
      get(id).setAttribute("aria-pressed", String(id === next));
    }
    input.setAttribute("aria-label", online ? "Search YouTube" : "Search library");
    input.maxLength = online ? 2048 : 150;
    input.placeholder = online ? "Search YouTube…" : "Find a song or artist…";
    input.value = value ?? (online ? "" : state.search);
    search(input.value);
    input.focus();
  }
  function youtube(track) {
    get("sheet").close();
    if (get("player").classList.contains("expanded")) get("minimise").click();
    switchTo("online", (track.artist + " " + track.title).slice(0, 150));
    input.scrollIntoView({ block: "center" });
  }
  get("local").onclick = () => switchTo("local");
  get("online").onclick = () => switchTo("online", input.value);
  get("clear").onclick = () => switchTo(source, "");
  if (document.location?.hash === "#youtube-check") {
    switchTo("online", "");
    results.scrollIntoView({ block: "center" });
  }
  return {
    search,
    stop,
    history,
    clearHistory,
    youtube,
    dispose() {
      revision++;
      stop();
      api.cancel();
      clearTimeout(timer);
      document.removeEventListener?.("visibilitychange", hide);
      for (const id of ["local", "online", "clear"]) get(id).onclick = null;
      modal.oncancel = null;
    },
  };
}
