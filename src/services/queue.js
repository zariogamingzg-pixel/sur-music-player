// One playback order. The rank map restores the original order after a toggle.
export function createQueue({ state, storage, getVisible, playTrack, restart, onChange, notify, disposed }) {
  function setQueue(ids, id, avoid) {
    state.order = new Map(ids.map((key, index) => [key, index]));
    const queue = [...state.order.keys()];
    if (state.shuffled) {
      for (let i = queue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [queue[i], queue[j]] = [queue[j], queue[i]];
      }
      if (id && queue.includes(id)) queue.unshift(...queue.splice(queue.indexOf(id), 1));
      else if (queue.length > 1 && queue[0] === avoid) {
        const j = 1 + Math.floor(Math.random() * (queue.length - 1));
        [queue[0], queue[j]] = [queue[j], queue[0]];
      }
    }
    state.queue = queue;
    state.queueIndex = queue.indexOf(id);
  }

  function startShuffle() {
    const ids = getVisible().map((track) => track.id);
    if (!ids.length) return notify("No songs in this collection.");
    state.shuffled = true;
    setQueue(ids, null, state.current);
    state.queueIndex = 0;
    const id = state.queue[0];
    return playTrack(id, storage.peekAudio?.(id));
  }

  function next(direction = 1, automatic = false) {
    if (!state.tracks.length || disposed()) return;
    if (!state.queue.length) {
      const ids = getVisible().map((track) => track.id);
      setQueue(ids.length ? ids : state.tracks.map((track) => track.id), state.current);
    }
    if (!state.queue.length) return;
    if (automatic && state.repeat === 2) {
      return restart();
    }
    if (direction < 0 && state.current && state.prefs.history && state.history.length) {
      const id = state.history.at(-1);
      // Crossing a session boundary may visit a song outside the new
      // collection. Keep the forward queue intact in that case.
      state.queueIndex = state.queueIndex === 0 ? -1 : state.queue.indexOf(id);
      return playTrack(id, storage.peekAudio?.(id), true);
    }
    const target =
      state.queueIndex < 0 ? (direction < 0 ? state.queue.length - 1 : 0) : state.queueIndex + direction;
    if (automatic && target >= state.queue.length && state.repeat === 0) {
      notify("End of this collection.");
      return;
    }
    if (target >= state.queue.length && state.shuffled) {
      const order = state.order;
      setQueue(state.queue, null, state.current);
      state.order = order;
    }
    state.queueIndex = (target + state.queue.length) % state.queue.length;
    const id = state.queue[state.queueIndex];
    return playTrack(id, (!automatic || state.prefs.gapless) && storage.peekAudio?.(id));
  }

  const queue = {
    startShuffle,
    next,
    setQueue,
    enqueue(ids, first = false) {
      const known = new Set(state.tracks.map((t) => t.id));
      const add = [...new Set(ids)].filter((id) => id !== state.current && known.has(id));
      const existing = new Set(add);
      const tail = state.queue.slice(state.queueIndex + 1).filter((id) => !existing.has(id));
      const head = state.queue.slice(0, state.queueIndex + 1).filter((id) => !existing.has(id));
      state.queueIndex = head.length - 1;
      state.queue = head.concat(first ? add.concat(tail) : tail.concat(add));
      state.order = new Map(state.queue.map((id, i) => [id, i]));
      onChange();
      notify("Queue updated.");
    },
    editQueue(from, to) {
      if (from <= state.queueIndex || from >= state.queue.length) return;
      if (to !== undefined && (to <= state.queueIndex || to >= state.queue.length)) return;
      const [id] = state.queue.splice(from, 1);
      if (to !== undefined) state.queue.splice(to, 0, id);
      state.order = new Map(state.queue.map((key, i) => [key, i]));
      onChange();
    },
    clearQueue() {
      state.queue = state.current ? [state.current] : [];
      state.queueIndex = state.queue.length - 1;
      state.order.clear();
      onChange();
    },
    jump(id) {
      if (!state.queue.includes(id)) queue.enqueue([id], true);
      state.queueIndex = state.queue.indexOf(id);
      return playTrack(id, storage.peekAudio?.(id));
    },

    toggleShuffle() {
      state.shuffled = !state.shuffled;
      const ids = state.queue.length ? [...state.queue] : getVisible().map((track) => track.id);
      ids.sort((a, b) => state.order.get(a) - state.order.get(b));
      setQueue(ids, state.pendingTrack || state.current);
      onChange();
      notify(state.shuffled ? "Shuffle on." : "Shuffle off. Original play order restored.");
    },
    cycleRepeat() {
      state.repeat = (state.repeat + 1) % 3;
      onChange();
      notify(`Repeat ${["off", "collection", "song"][state.repeat]}.`);
    },
  };
  return queue;
}
