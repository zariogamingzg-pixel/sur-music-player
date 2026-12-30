import { node, button } from "./dom.js";

export function parseLyrics(text) {
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    const stamps = /\[(\d+):(\d{1,2}(?:\.\d+)?)\]/g;
    for (const match of line.matchAll(stamps)) {
      lines.push({
        seconds: Number(match[1]) * 60 + Number(match[2]),
        text: line.replace(stamps, "").trim(),
      });
    }
  }
  return lines.sort((a, b) => a.seconds - b.seconds);
}

export function createNow({ document, state, player, library, panels, searchUI }) {
  const get = (id) => document.getElementById(id);
  const root = get("player"),
    art = get("art"),
    sheet = get("sheet");
  const current = () => state.tracks.find((t) => t.id === state.current);
  let lastArt,
    expanded = false,
    sync,
    start,
    lyricID;
  function expand(value) {
    expanded = value;
    root.classList.toggle("expanded", value);
    get("playing").setAttribute("aria-expanded", String(value));
    get("playing").setAttribute("aria-label", value ? "Minimise player" : "Now Playing");
    if (document.querySelector) document.querySelector("main").inert = value;
  }
  function lyrics() {
    const t = current();
    if (!t) return;
    lyricID = t.id;
    const file = node("input");
    file.type = "file";
    file.accept = ".txt,.lrc,text/plain";
    file.setAttribute("aria-label", "Import lyrics");
    const text = node("textarea");
    text.placeholder = "Paste your lyrics or LRC timestamps";
    text.value = t.lyrics ?? t.embedded ?? "";
    file.onchange = async () => {
      if (!file.files[0]) return;
      if (file.files[0].size > 500000) return alert("Choose a file under 500 KB.");
      text.value = await file.files[0].text();
    };
    const edit = node("details");
    edit.append(
      node("summary", "Import LRC or text"),
      file,
      text,
      button("Save lyrics", async () => {
        if (t.lyrics && !confirm("Replace saved lyrics?")) return;
        if (!(await library.updateTrack(t.id, { lyrics: text.value.slice(0, 500000) })))
          return alert("Could not save lyrics.");
        lyrics();
      }),
    );
    const body = node("div", undefined, "lines");
    panels.show(t.title, edit, body);
    sheet.classList.toggle("lyrics", true);
    const lines = parseLyrics(text.value);
    sync = null;
    if (!lines.length)
      return body.append(node("p", text.value || "No lyrics saved. Add your own lyrics above."));
    let active = -1,
      manual = 0;
    const pauseScroll = () => {
      manual = Date.now() + 6000;
    };
    body.ontouchstart = body.onwheel = body.onpointerdown = pauseScroll;
    const buttons = lines.map((line) => button(line.text, () => player.seekTo(line.seconds)));
    body.append(...buttons);
    sync = (time) => {
      const index = lines.findLastIndex((line) => line.seconds <= time);
      if (index === active) return;
      buttons[active]?.classList.remove("active");
      active = index;
      buttons[index]?.classList.add("active");
      if (Date.now() > manual) buttons[index]?.scrollIntoView({ block: "center" });
    };
    sync(player.element.currentTime);
  }
  function render() {
    const t = current();
    if (sheet.open && sheet.classList?.contains("lyrics") && lyricID !== t?.id) {
      if (t) lyrics();
      else sheet.close();
    }
    if (!document.defaultView) return;
    const image = t?.art;
    for (const id of ["like", "lyrics", "options", "find-video"]) get(id).disabled = !t;
    get("like").textContent = t?.favourite ? "♥" : "♡";
    get("like").setAttribute("aria-pressed", String(!!t?.favourite));
    root.classList.toggle("dynamic", state.prefs.artwork);
    if (lastArt === image) return;
    lastArt = image;
    art.textContent = image ? "" : "♫";
    root.style.setProperty("--art", image ? "url(" + image + ")" : "none");
    root.style.removeProperty("--tint");
    if (image) {
      const img = new Image();
      img.onload = () => {
        if (image !== lastArt) return;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        root.style.setProperty("--tint", "rgb(" + [r, g, b] + ")");
      };
      img.src = image;
    }
  }
  const handlers = {
    playing: () => expand(!expanded),
    minimise: () => expand(false),
    like: () => library.toggleFavourite(state.current),
    lyrics,
    options: () => panels.more(current()),
    "find-video": () => {
      expand(false);
      searchUI.youtube(current());
    },
  };
  for (const [id, fn] of Object.entries(handlers)) get(id).onclick = fn;
  get("playing").onkeydown = (e) => {
    if (["Enter", " "].includes(e.key)) {
      e.preventDefault();
      handlers.playing();
    }
  };
  root.ontouchstart = (e) => {
    start = e.target.tagName === "INPUT" ? null : e.touches[0].clientY;
  };
  root.ontouchend = (e) => {
    if (start === null) return;
    const dy = e.changedTouches[0].clientY - start;
    if (Math.abs(dy) > 70) expand(dy < 0);
  };
  const escape = (e) => {
    if (expanded && e.key === "Escape" && !sheet.open) expand(false);
  };
  document.addEventListener?.("keydown", escape);
  return {
    render,
    progress(time) {
      if (sheet.open && sheet.classList.contains("lyrics")) sync?.(time);
      else sync = null;
    },
    dispose() {
      root.ontouchstart = root.ontouchend = get("playing").onkeydown = null;
      for (const id of Object.keys(handlers)) get(id).onclick = null;
      document.removeEventListener?.("keydown", escape);
    },
  };
}
