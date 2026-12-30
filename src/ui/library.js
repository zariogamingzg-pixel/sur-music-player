import { formatTime } from "../utils/format.js";

/** Library rendering and user input. All persistence is delegated to actions. */
export function createLibraryUI(document, state, library, player, actions) {
  const get = (id) => document.getElementById(id);
  let removalPending = false;
  const bindings = [];
  const rowBindings = [];

  function bindNode(node, event, handler, list = bindings) {
    node[event] = handler;
    list.push([node, event]);
  }

  function bind(id, event, handler) {
    bindNode(get(id), event, handler);
  }

  function clearBindings(list) {
    for (const [node, event] of list) node[event] = null;
    list.length = 0;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function option(text, value) {
    const node = element("option", "", text);
    node.value = value;
    return node;
  }

  function confirmRemoval(track) {
    const dialog = get("delete-dialog");
    if (dialog.open || removalPending) return;
    dialog.returnValue = "cancel";
    dialog.showModal();
    removalPending = true;
    const close = async () => {
      removalPending = false;
      pendingClose = null;
      if (dialog.returnValue === "remove") await library.removeTrack(track.id);
    };
    dialog.addEventListener("close", close, { once: true });
    pendingClose = close;
  }
  let pendingClose;

  function trackTools(track, inline = false) {
    const listeners = inline ? rowBindings : [];
    let add;
    if (state.playlists.length) {
      add = element("select");
      add.setAttribute("aria-label", `Playlist membership for ${track.title}`);
      add.append(option(inline ? "＋ List" : "Add to or remove from playlist", ""));
      for (const playlist of state.playlists) {
        add.append(option(`${playlist.tracks.includes(track.id) ? "✓ " : ""}${playlist.name}`, playlist.id));
      }
      bindNode(
        add,
        "onchange",
        async () => {
          if (!add.value) return;
          if (!inline) get("sheet").close();
          add.disabled = true;
          try {
            await library.togglePlaylistTrack(add.value, track.id);
          } finally {
            add.disabled = false;
            add.value = "";
          }
        },
        listeners,
      );
    }
    const remove = element("button", "remove", inline ? "×" : "Remove from library");
    remove.setAttribute("aria-label", `Remove ${track.title}`);
    bindNode(
      remove,
      "onclick",
      () => {
        if (!inline) get("sheet").close();
        confirmRemoval(track);
      },
      listeners,
    );
    return { add, remove };
  }

  function renderTrack(track, index, visible) {
    const row = element("li", "track" + (state.current === track.id ? " current" : ""));
    row.dataset.id = track.id;
    const select = element("button", "track-main");
    select.setAttribute("aria-label", `Play ${track.title} by ${track.artist}`);
    const info = element("span", "song-info");
    info.append(element("strong", "", track.title), element("small", "", track.artist));
    const cover = element(
      "span",
      "number",
      state.current === track.id ? "♫" : String(index + 1).padStart(2, "0"),
    );
    if (track.art) {
      cover.textContent = "";
      cover.style.background = "center / cover url(" + track.art + ")";
    }
    select.append(cover, info);
    if (track.duration) select.append(element("span", "song-length", formatTime(track.duration)));
    if (state.current === track.id) select.setAttribute("aria-current", "true");
    bindNode(
      select,
      "onclick",
      () =>
        player.select(
          track.id,
          visible.map((item) => item.id),
        ),
      rowBindings,
    );
    const heart = element("button", "heart" + (track.favourite ? " on" : ""), track.favourite ? "♥" : "♡");
    heart.setAttribute("aria-label", `${track.favourite ? "Unfavourite" : "Favourite"} ${track.title}`);
    heart.setAttribute("aria-pressed", String(track.favourite));
    bindNode(
      heart,
      "onclick",
      async () => {
        heart.disabled = true;
        try {
          await library.toggleFavourite(track.id);
        } finally {
          heart.disabled = false;
        }
      },
      rowBindings,
    );
    row.append(select, heart);
    const { add, remove } = trackTools(track, true);
    if (add) row.append(add);
    const more = element("button", "more", "•••");
    more.setAttribute("aria-label", "More options for " + track.title);
    bindNode(more, "onclick", () => actions.more(track), rowBindings);
    row.append(more);
    row.append(remove);
    return row;
  }

  return {
    trackTools,
    bind() {
      // Keep the picker click synchronous in the original tap for iOS.
      bind("import", "onclick", () => get("files").click());
      bind("empty-import", "onclick", () => get("files").click());
      bind("files", "onchange", async () => {
        try {
          await library.importFiles(Array.from(get("files").files));
        } finally {
          get("files").value = "";
        }
      });
      bind("search", "oninput", () => actions.search(get("search").value));
      bind("list-sort", "onchange", () => {
        state.prefs.playlistSort = get("list-sort").value;
        library.setCollection({});
      });
      bind("sort", "onchange", () => library.setCollection({ sort: get("sort").value }));
      for (const button of document.querySelectorAll("[data-view]")) {
        bindNode(button, "onclick", () => library.setCollection({ view: button.dataset.view }));
      }
      bind("playlist", "onchange", () => library.setCollection({ view: get("playlist").value || "all" }));
      bind("new-playlist", "onclick", () => {
        get("playlist-dialog").showModal();
        get("playlist-name").focus();
      });
      bind("close-playlist", "onclick", () => get("playlist-dialog").close());
      bind("playlist-form", "onsubmit", async (event) => {
        event.preventDefault();
        const created = await library.createPlaylist(get("playlist-name").value);
        if (created) {
          get("playlist-dialog").close();
          get("playlist-name").value = "";
        }
      });
      bind("help", "onclick", () => get("guide").showModal());
      bind("close-guide", "onclick", () => get("guide").close());
    },
    render() {
      clearBindings(rowBindings);
      get("count").textContent = `${state.tracks.length} track${state.tracks.length === 1 ? "" : "s"}`;
      for (const button of document.querySelectorAll("[data-view]")) {
        button.classList.toggle("active", button.dataset.view === state.view);
      }
      get("list-sort").value = state.prefs.playlistSort;
      get("list-sort").hidden = state.playlists.length < 2;
      get("playlist").replaceChildren(
        option("Playlists", ""),
        ...[...state.playlists]
          .sort((a, b) =>
            state.prefs.playlistSort === "size"
              ? b.tracks.length - a.tracks.length
              : state.prefs.playlistSort === "name"
                ? a.name.localeCompare(b.name)
                : Number(!!b.favourite) - Number(!!a.favourite) ||
                  (a.folder || "").localeCompare(b.folder || "") ||
                  a.name.localeCompare(b.name),
          )
          .map((p) => option((p.favourite ? "♥ " : "") + (p.folder ? p.folder + " / " : "") + p.name, p.id)),
      );
      get("playlist").value = state.playlists.some((playlist) => playlist.id === state.view)
        ? state.view
        : "";
      const visible = library.getVisible();
      actions.render(visible);
      get("tracks").replaceChildren();
      get("intro").hidden = !!state.tracks.length || !get("youtube").hidden;
      get("collections").hidden = get("summary").hidden = !state.tracks.length && !state.playlists.length;
      get("start-shuffle").disabled = !visible.length;
      get("empty").hidden = state.tracks.length > 0;
      if (state.tracks.length && !visible.length) {
        get("tracks").append(
          element("li", "status", "No songs here yet. Try another search or add songs to this playlist."),
        );
      }
      visible.forEach((track, index) => get("tracks").append(renderTrack(track, index, visible)));
      const bytes = state.tracks.reduce((total, track) => total + track.size, 0);
      get("storage").textContent = `${(bytes / 1048576).toFixed(1)} MB · stored on this device`;
      for (const id of ["import", "empty-import"]) get(id).disabled = state.importing || state.libraryError;
    },
    dispose() {
      clearBindings(bindings);
      clearBindings(rowBindings);
      if (pendingClose) get("delete-dialog").removeEventListener("close", pendingClose);
    },
  };
}
