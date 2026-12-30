import { button, node } from "./dom.js";
import { formatTime, createID } from "../utils/format.js";
import { smart, groups, group } from "../services/collections.js";

function reorder(list, items, move) {
  let from;
  items.forEach((row, i) => {
    row.draggable = true;
    row.ondragstart = (e) => {
      from = i;
      e.dataTransfer.setData("text/plain", String(i));
    };
    row.ondragover = (e) => e.preventDefault();
    row.ondrop = (e) => {
      e.preventDefault();
      if (from !== undefined) move(from, i);
    };
    for (const direction of [-1, 1]) {
      const target = i + direction;
      const arrow = button(direction < 0 ? "↑" : "↓", () => move(i, target));
      arrow.disabled = !items[target];
      arrow.setAttribute("aria-label", direction < 0 ? "Move up" : "Move down");
      row.append(arrow);
    }
    list.append(row);
  });
}

export function createPanels({ document, state, library, player, searchUI, trackTools }) {
  const get = (id) => document.getElementById(id);
  const sheet = get("sheet");
  const track = (id) => state.tracks.find((t) => t.id === id);
  const close = () => sheet.close();
  let queueOpen = false;
  function show(text, ...contents) {
    queueOpen = false;
    const title = node("h2", text);
    title.id = "sheet-title";
    const header = node("div", undefined, "dialog-head");
    header.append(title, button("Done", close));
    sheet.replaceChildren(header, ...contents);
    sheet.classList.toggle("lyrics", false);
    sheet.classList.toggle("song-menu", false);
    if (!sheet.open) sheet.showModal();
  }
  function more(t) {
    if (!t) return;
    const info = node(
      "p",
      [
        t.artist,
        t.album,
        t.albumArtist,
        t.genre,
        t.year,
        t.number && "Track " + t.number,
        t.duration && formatTime(t.duration),
        (state.stats[t.id]?.plays || 0) + " plays",
      ]
        .filter(Boolean)
        .join(" · "),
    );
    const { add, remove } = trackTools(t);
    show(
      t.title,
      info,
      button("Play next", () => {
        player.enqueue([t.id], true);
        close();
      }),
      button("Add to end of queue", () => {
        player.enqueue([t.id]);
        close();
      }),
      button(t.pinned ? "Unpin" : "Pin song", () => {
        library.updateTrack(t.id, { pinned: !t.pinned });
        close();
      }),
      button("Search on YouTube", () => searchUI.youtube(t)),
      ...(add ? [add] : []),
      remove,
    );
    sheet.classList.add("song-menu");
  }
  function queue() {
    const list = node("div");
    const start = state.queueIndex + 1;
    const items = state.queue.slice(start).map((id, i) => {
      const row = node("div", undefined, "line");
      row.append(
        button(track(id).title, () => {
          player.jump(id);
          close();
        }),
        button("Remove", () => {
          player.editQueue(start + i);
        }),
      );
      return row;
    });
    reorder(list, items, (a, b) => {
      player.editQueue(start + a, start + b);
    });
    if (!items.length) list.append(node("p", "Add a song using its ••• menu."));
    show(
      "Up Next",
      node("p", track(state.current)?.title || "Nothing playing"),
      list,
      button("Clear queue", () => {
        if (confirm("Clear the playback queue?")) {
          player.clearQueue();
        }
      }),
      node("h3", "Previously played"),
      ...[...state.history].reverse().map((id) =>
        button(track(id)?.title, () => {
          player.jump(id);
          close();
        }),
      ),
    );
    queueOpen = true;
  }
  function browse() {
    const select = (view) => {
      library.setCollection({ view });
      close();
    };
    show(
      "Browse",
      node("h3", "Smart playlists"),
      ...Object.entries(smart).map(([id, name]) => button(name, () => select(id))),
    );
    const folders = new Map();
    for (const p of state.playlists) {
      const name = p.folder || "Playlists";
      if (!folders.has(name)) folders.set(name, []);
      folders.get(name).push(p);
    }
    for (const [name, lists] of folders) {
      sheet.append(
        node("h3", name),
        ...lists.sort((a, b) => a.name.localeCompare(b.name)).map((p) => button(p.name, () => select(p.id))),
      );
    }
    for (const [key, label] of Object.entries(groups)) {
      const values = [...new Set(state.tracks.map((t) => group(t, key)))].sort();
      sheet.append(
        node("h3", label),
        ...values.map((value) => button(value, () => select(key + ":" + value))),
      );
    }
  }
  function edit(p) {
    const change = async (fn) => {
      if (await library.editPlaylist(p.id, fn)) {
        const updated = state.playlists.find((item) => item.id === p.id);
        if (updated) edit(updated);
        else close();
      } else alert("Could not save changes.");
    };
    const fields = ["name", "description", "folder"].map((key) => {
      const input = node("input");
      input.value = p[key] || "";
      input.placeholder = key === "folder" ? "Folder name" : key;
      input.maxLength = key === "description" ? 300 : 60;
      input.setAttribute("aria-label", key);
      return input;
    });
    const art = node("input");
    art.type = "file";
    art.accept = "image/jpeg,image/png";
    art.setAttribute("aria-label", "Playlist cover");
    const save = button(
      "Save details",
      async () => {
        const [name, description, folder] = fields.map((f) => f.value.trim());
        if (!name) return fields[0].focus();
        const file = art.files[0];
        if (file && (!/^image\/(png|jpeg)$/.test(file.type) || file.size > 2000000))
          return alert("Choose a JPEG or PNG under 2 MB.");
        let cover = p.art;
        if (file) {
          const reader = new FileReader();
          reader.readAsDataURL(file);
          try {
            cover = await new Promise((resolve, reject) => {
              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;
            });
          } catch {
            return alert("Cannot read cover.");
          }
        }
        change((item) => ({ ...item, name, description, folder, art: cover }));
      },
      "primary",
    );
    const list = node("div");
    const selected = new Set(p.tracks);
    const choices = state.tracks.map((t) => {
      const field = node("label"),
        box = node("input");
      box.type = "checkbox";
      box.checked = selected.has(t.id);
      box.onchange = () => (box.checked ? selected.add(t.id) : selected.delete(t.id));
      field.append(box, t.title + " · " + t.artist);
      return field;
    });
    const rows = p.tracks.map((id) => {
      const row = node("div", undefined, "line");
      row.append(node("span", track(id)?.title));
      return row;
    });
    reorder(list, rows, (a, b) =>
      change((item) => {
        item.tracks.splice(b, 0, ...item.tracks.splice(a, 1));
        return item;
      }),
    );
    const labels = fields.map((field) => {
      const label = node("label", field.placeholder);
      label.append(field);
      return label;
    });
    show(
      "Edit playlist",
      ...labels,
      node("small", "Cover · JPEG or PNG"),
      art,
      save,
      button(p.favourite ? "Unfavourite" : "Favourite", () =>
        change((item) => ({ ...item, favourite: !item.favourite })),
      ),
      button("Duplicate", async () => {
        await change((item) => ({ ...item, id: createID(), name: item.name + " copy" }));
        close();
      }),
      button("Delete", () => {
        if (confirm("Delete this playlist?")) change(() => null);
      }),
      node("h3", "Play order"),
      list,
      node("h3", "Choose songs"),
      ...choices,
      button("Apply selection", () => change((item) => ({ ...item, tracks: [...selected] })), "primary"),
    );
  }
  function render(visible) {
    if (!document.defaultView) return;
    if (sheet.open && queueOpen) queue();
    const p = state.playlists.find((item) => item.id === state.view);
    const title =
      p?.name ||
      smart[state.view] ||
      state.view.split(":").slice(1).join(":") ||
      (state.view === "all" ? "All songs" : "Favourites");
    const summary = get("summary");
    summary.replaceChildren();
    if (p?.art) {
      const img = node("img");
      img.src = p.art;
      img.alt = "";
      summary.append(img);
    }
    const total = visible.reduce((sum, t) => sum + (t.duration || 0), 0);
    summary.append(
      node("strong", title),
      node(
        "small",
        visible.length +
          (visible.length === 1 ? " song" : " songs") +
          (total ? " · " + formatTime(total) : ""),
      ),
    );
    if (p) summary.append(button("Edit playlist", () => edit(p)));
    if (visible.length) summary.append(button("Queue all", () => player.enqueue(visible.map((t) => t.id))));
    if (p?.description) summary.append(node("p", p.description));
    get("sort").value = state.sort;
    get("direction").textContent = state.descending ? "↓" : "↑";
  }
  const handlers = {
    browse,
    queue,
    direction: () => library.setCollection({ descending: !state.descending }),
  };
  for (const [id, fn] of Object.entries(handlers)) get(id).onclick = fn;
  return {
    show,
    more,
    queue,
    render,
    dispose() {
      for (const id of Object.keys(handlers)) get(id).onclick = null;
      sheet.replaceChildren();
    },
  };
}
