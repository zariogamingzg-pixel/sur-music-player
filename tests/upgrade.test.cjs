const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createBrowser } = require("./helpers/browser.cjs");

async function fixture(names = []) {
  const browser = createBrowser({ media: true });
  const { createApp } = await import("../src/app.js");
  const app = createApp(browser.env);
  await app.ready;
  await app.library.importFiles(names.map((name) => new File(["sample"], name + ".mp3")));
  return { ...browser, ...app };
}

test("primary shuffle starts in the tap, handles empty/single and respects scope", async () => {
  const app = await fixture();
  const { get, library, player, state } = app;
  const shuffle = get("start-shuffle").onclick;
  shuffle();
  assert.equal(state.current, null);
  await library.importFiles([new File(["a"], "A.mp3")]);
  const pending = shuffle();
  assert.equal(get("audio").paused, false);
  await pending;
  player.pause();
  await library.importFiles([new File(["b"], "B.mp3"), new File(["c"], "C.mp3")]);
  const a = state.current;
  await shuffle();
  assert.notEqual(state.current, a);
  const first = state.current;
  const heard = [first];
  for (let i = 0; i < 2; i++) {
    await player.next();
    heard.push(state.current);
  }
  assert.equal(new Set(heard).size, 3);
  await player.next(-1);
  assert.equal(state.current, heard[1]);
  const p = await library.createPlaylist("Solo");
  await library.togglePlaylistTrack(p.id, a);
  await shuffle();
  assert.deepEqual(state.queue, [a]);
  const src = get("audio").src;
  player.toggleShuffle();
  assert.equal(get("audio").src, src);
  app.dispose();
});

test("YouTube proxy validates, keeps credentials server-side and reports failures", async () => {
  const { search } = await import("../netlify/functions/youtube.mjs");
  const req = new Request("https://sur.test/api/youtube?q=Test");
  assert.equal((await search(req)).status, 503);
  assert.equal((await search(new Request("https://sur.test/"), "key")).status, 400);
  assert.equal((await search(req, "key", async () => new Response("", { status: 403 }))).status, 403);
  const result = await search(req, "secret", async (url) => {
    assert(!url.includes("secret"));
    if (url.includes("/videos?"))
      return Response.json({
        items: [{ id: "123", status: { embeddable: true }, contentDetails: { duration: "PT4M" } }],
      });
    return Response.json({
      items: [
        { id: { videoId: "123" }, snippet: { title: "Test", thumbnails: { default: { url: "img" } } } },
      ],
    });
  });
  assert.equal((await result.json()).items[0].title, "Test");
});

test("video input, cache and visible player handoff", async () => {
  const { createSearch, videoID, createVideo } = await import("../src/services/youtube.js");
  assert.equal(videoID("https://youtu.be/abcdefghijk?t=1"), "abcdefghijk");
  assert.equal(videoID("https://music.youtube.com/watch?v=abcdefghijk"), "abcdefghijk");
  assert.equal(videoID("https://youtube.com.example.org/watch?v=abcdefghijk"), null);
  assert.equal(videoID("A & B +"), null);
  let count = 0;
  const api = createSearch(async () => {
    count++;
    return Response.json({ items: [] });
  });
  await api.query("a");
  await api.query("a");
  assert.equal(count, 1);
  await assert.rejects(createSearch(async () => new Response("", { status: 404 })).query("b"), /server/);
  const app = await fixture(["A", "B"]);
  await app.player.startShuffle();
  app.get("audio").currentTime = 9;
  const queue = [...app.state.queue];
  let events,
    destroyed = false;
  const video = createVideo(app.player, async () => ({
    Player: class {
      constructor(target, options) {
        events = options.events;
      }
      destroy() {
        destroyed = true;
      }
    },
  }));
  await video.open("id", videoTarget(), assert.fail);
  let starts = 0;
  events.onReady({
    target: {
      playVideo() {
        starts++;
      },
    },
  });
  assert.equal(starts, 1);
  events.onStateChange({ data: 1 });
  assert(app.get("audio").paused);
  video.stop();
  await app.player.resume();
  assert(destroyed);
  assert.equal(app.get("audio").currentTime, 9);
  assert.deepEqual(app.state.queue, queue);
  app.dispose();
});

test("queue edits and session restoration keep the player paused", async () => {
  const app = await fixture(["A", "B", "C"]);
  const [a, b, c] = app.state.tracks.map((t) => t.id);
  await app.player.select(a, [a, b, c]);
  app.player.enqueue([c, c], true);
  assert.deepEqual(app.state.queue, [a, c, b]);
  app.player.editQueue(1, 2);
  app.player.editQueue(1);
  assert.deepEqual(app.state.queue, [a, c]);
  app.get("audio").currentTime = 42;
  app.player.cycleRepeat();
  app.dispose();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const { createApp } = await import("../src/app.js");
  const browser = createBrowser({ database: app.database });
  const reopened = createApp(browser.env);
  await reopened.ready;
  assert.equal(reopened.state.current, a);
  assert.deepEqual(reopened.state.queue, [a, c]);
  assert.equal(reopened.state.repeat, 1);
  assert(browser.get("audio").paused);
  assert.equal(browser.get("audio").currentTime, 42);
  reopened.dispose();
});

test("tags, album shuffle, duplicate protection and playlist edits", async () => {
  const { parseTags } = await import("../src/services/metadata.js");
  const bytes = Buffer.concat([
    Buffer.from("ID3"),
    Buffer.from([3, 0, 0, 0, 0, 0, 14]),
    Buffer.from("TALB"),
    Buffer.from([0, 0, 0, 4, 0, 0, 0]),
    Buffer.from("Sun"),
  ]);
  assert.equal(parseTags(bytes).album, "Sun");
  const app = await fixture(["a", "b", "c"]);
  const [a, b] = app.state.tracks;
  await app.library.updateTrack(a.id, { album: "Sun" });
  app.library.setCollection({ view: "album:Sun" });
  await app.player.startShuffle();
  assert.deepEqual(app.state.queue, [a.id]);
  const p = await app.library.createPlaylist("Songs");
  await app.library.editPlaylist(p.id, (item) => ({ ...item, name: "New", tracks: [b.id, a.id, a.id] }));
  assert.deepEqual(
    app.library.getVisible().map((t) => t.id),
    [b.id, a.id],
  );
  assert.equal(app.state.playlists[0].name, "New");
  await app.library.editPlaylist(p.id, () => null);
  assert.equal(app.state.playlists.length, 0);
  app.dispose();
});

test("listening excludes pauses and seeks, qualifies once at half or 30 seconds", async () => {
  const { createListening, summarize } = await import("../src/services/listening.js");
  const { createAppState } = await import("../src/core/app-state.js");
  const state = createAppState();
  state.current = "song";
  let now = Date.now();
  const audio = { currentTime: 0, duration: 40 };
  const listener = createListening(state, audio, () => now);
  function tick(n) {
    now += n * 1000;
    audio.currentTime += n;
    listener.sample();
  }
  listener.start();
  tick(10);
  listener.stop();
  now += 60000;
  listener.start();
  audio.currentTime += 5;
  listener.baseline();
  tick(10);
  tick(2);
  assert.equal(state.stats.song.plays, 1);
  audio.duration = 300;
  listener.reset();
  tick(29);
  assert.equal(state.stats.song.plays, 1);
  tick(1);
  const summary = summarize(state.sessions, [], "all", new Date(now));
  assert.equal(summary.seconds, 52);
  assert.equal(summary.plays, 2);
  assert.equal(summary.unique, 1);
});

test("repeat all avoids a boundary repeat, previous preserves scope and sleep overrides repeat", async () => {
  const app = await fixture(["A", "B", "C"]);
  const { player, state, library } = app;
  const [a, b, c] = state.tracks.map((t) => t.id);
  await player.select(c, [a, b, c]);
  const p = await library.createPlaylist("Pair");
  await library.editPlaylist(p.id, (item) => ({ ...item, tracks: [a, b] }));
  await player.startShuffle();
  const pair = [...state.queue];
  await player.next(-1);
  assert.equal(state.current, c);
  assert.deepEqual(state.queue, pair);
  await player.next();
  assert.equal(state.current, pair[0]);
  await player.next();
  player.cycleRepeat();
  await player.next(1, true);
  assert.notEqual(state.current, pair[1]);
  player.cycleRepeat();
  player.sleep("end");
  await player.element.emit("ended");
  assert(player.element.paused);
  assert.equal(player.deadline, 0);
  await player.element.emit("error");
  assert(player.element.paused);
  app.dispose();
});

test("personal backup remaps IDs and rejects invalid preferences", async () => {
  const { backup, readBackup } = await import("../src/services/backup.js");
  const app = await fixture(["A"]);
  const p = await app.library.createPlaylist("Test");
  await app.library.togglePlaylistTrack(p.id, app.state.tracks[0].id);
  const copy = structuredClone(backup(app.state));
  app.state.tracks[0].id = "newId";
  const result = readBackup(copy, app.state);
  assert.deepEqual(result.playlists[0].tracks, ["newId"]);
  copy.prefs.fade = -2;
  assert.throws(() => readBackup(copy, app.state));
  app.dispose();
});

test("lyrics parse multiple timestamps and retain static text fallback", async () => {
  const { parseLyrics } = await import("../src/ui/now.js");
  assert.deepEqual(
    parseLyrics("[00:10.50][00:02.00]A").map((x) => x.seconds),
    [2, 10.5],
  );
  assert.deepEqual(parseLyrics("static"), []);
});

test("loopback preview runs the search function and reloads credentials without exposing them", async (t) => {
  const { createPreview } = require("../scripts/serve.cjs");
  let key = "";
  const requests = [];
  const server = createPreview(
    () => key,
    async (url, opts) => {
      requests.push([new URL(url), opts.headers["X-Goog-Api-Key"]]);
      if (url.includes("/videos?"))
        return Response.json({
          items: [
            {
              id: "abcdefghijk",
              contentDetails: { duration: "PT3M" },
              player: { embedWidth: "640", embedHeight: "360" },
            },
          ],
        });
      return Response.json({
        items: [
          {
            id: { videoId: "abcdefghijk" },
            snippet: { title: "Result", channelTitle: "Channel", thumbnails: { medium: { url: "thumb" } } },
          },
        ],
        nextPageToken: "next",
      });
    },
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const url = base + "/api/youtube?q=A%20%26%20B";
  assert.equal((await fetch(base + "/.env")).status, 404);
  assert.equal((await fetch(url)).status, 503);
  assert.equal(requests.length, 0);
  key = "test-only";
  const res = await fetch(url);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.items[0].duration, "PT3M");
  assert.equal(body.next, "next");
  assert(!JSON.stringify(body).includes(key));
  assert.equal(requests.length, 2);
  const [search, header] = requests[0];
  assert.equal(header, key);
  assert.equal(search.searchParams.get("q"), "A & B");
  for (const param of ["videoEmbeddable", "videoSyndicated"])
    assert.equal(search.searchParams.get(param), "true");
  assert.equal((await fetch(url, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
});

test("the search client routes only VS Code preview origins to the loopback API", async () => {
  const { createSearch } = await import("../src/services/youtube.js");
  for (const [origin, prefix] of [
    ["http://localhost:5500", "http://127.0.0.1:4173"],
    ["http://127.0.0.1:5500", "http://127.0.0.1:4173"],
    ["http://127.0.0.1:4173", ""],
    ["https://sur.example", ""],
  ]) {
    const client = createSearch(async (url, opts) => {
      assert.equal(url, prefix + "/api/youtube?q=Artist+%26+Title&page=");
      assert.equal(opts.cache, "no-store");
      return Response.json({ items: [] });
    }, origin);
    await client.query("Artist & Title");
  }
});

test("preview allows only the two local Live Server origins and reports handler failures", async (t) => {
  const { createPreview } = require("../scripts/serve.cjs");
  let broken = false;
  const server = createPreview(
    () => {
      if (broken) throw Error("private error");
      return "test";
    },
    async () => Response.json({ items: [] }),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const endpoint = "http://127.0.0.1:" + server.address().port + "/api/youtube?q=metronome";
  for (const origin of ["http://localhost:5500", "http://127.0.0.1:5500", "https://unrelated.example"]) {
    const res = await fetch(endpoint, { headers: { origin, "sec-fetch-site": "cross-site" } });
    const allowed = origin.endsWith(":5500");
    assert.equal(res.status, allowed ? 200 : 403);
    assert.equal(res.headers.get("access-control-allow-origin"), allowed ? origin : null);
  }
  broken = true;
  const failure = await fetch(endpoint);
  assert.equal(failure.status, 500);
  assert.deepEqual(await failure.json(), {});
});

test("YouTube excludes Shorts on paginated searches and keeps short landscape videos", async () => {
  const { search } = await import("../netlify/functions/youtube.mjs");
  const videos = [
    ["portrait", "PT59S", "1138"],
    ["square", "PT3M", "640"],
    ["unknown", "PT2M"],
    ["landscape", "PT1M23S", "360"],
    ["tagged #Shorts", "PT45S", "360"],
    ["long", "PT3M1S", "1138"],
    ["concert", "PT1H"],
  ];
  const request = new Request("https://sur.test/api/youtube?q=test&page=two");
  const page = {
    nextPageToken: "three",
    items: videos.map(([videoId]) => ({
      id: { videoId },
      snippet: { title: videoId, thumbnails: { default: { url: "img" } } },
    })),
  };
  const result = await search(request, "test", async (url) => {
    if (url.includes("/search?")) return Response.json(page);
    const params = new URL(url).searchParams;
    assert(params.get("part").includes("player"));
    assert.equal(params.get("maxWidth"), "640");
    return Response.json({
      items: videos.map(([id, duration, embedHeight]) => ({
        id,
        contentDetails: { duration },
        player: { embedWidth: "640", embedHeight },
      })),
    });
  });
  const body = await result.json();
  assert.equal(body.next, "three");
  assert.deepEqual(
    body.items.map((item) => item.id),
    ["landscape", "long", "concert"],
  );
  const failed = await search(request, "test", async (url) =>
    url.includes("/search?") ? Response.json(page) : new Response("", { status: 500 }),
  );
  assert.equal(failed.status, 502);
});

test("YouTube filters missing, private, restricted and region-blocked uploads", async () => {
  const { search } = await import("../netlify/functions/youtube.mjs");
  const details = [
    {
      id: "ok",
      status: { embeddable: true },
      contentDetails: { duration: "PT1M", regionRestriction: { allowed: ["ZA"] } },
    },
    { id: "blocked", contentDetails: { regionRestriction: { blocked: ["ZA"] } } },
    { id: "limited", contentDetails: { regionRestriction: { allowed: ["US"] } } },
    { id: "private", status: { privacyStatus: "private" } },
    { id: "disabled", status: { embeddable: false } },
    { id: "age", contentDetails: { contentRating: { ytRating: "ytAgeRestricted" } } },
  ];
  for (const video of details) video.contentDetails = { ...video.contentDetails, duration: "PT4M" };
  const result = await search(
    new Request("https://sur.test/api/youtube?q=example"),
    "test",
    async (url) => {
      if (url.includes("/videos?")) return Response.json({ items: details });
      assert.equal(new URL(url).searchParams.get("regionCode"), "ZA");
      return Response.json({
        items: [...details, { id: "missing" }].map(({ id }) => ({
          id: { videoId: id },
          snippet: { title: id, thumbnails: { default: { url: "img" } } },
        })),
      });
    },
    "ZA",
  );
  assert.deepEqual(
    (await result.json()).items.map((t) => t.id),
    ["ok"],
  );
});

function videoTarget() {
  return {
    ownerDocument: {
      location: { origin: "http://127.0.0.1:4173" },
      createElement: () => ({
        remove() {
          this.removed = true;
        },
      }),
    },
    replaceChildren(frame) {
      this.frame = frame;
    },
  };
}

test("stalled start offers manual controls and closing removes the player", async () => {
  const { createVideo } = await import("../src/services/youtube.js");
  let events,
    timeout,
    apiCalls = 0;
  const player = createVideo(
    { pause() {} },
    async () => {
      apiCalls++;
      return {
        Player: class {
          constructor(frame, options) {
            events = options.events;
          }
          destroy() {}
        },
      };
    },
    {
      setTimeout(fn) {
        timeout = fn;
      },
      clearTimeout() {
        timeout = null;
      },
    },
  );
  const host = videoTarget();
  const statuses = [];
  const status = (...args) => statuses.push(args);
  await player.open("abcdefghijk", host, assert.fail, status);
  const first = host.frame;
  assert.equal(new URL(first.src).searchParams.get("origin"), host.ownerDocument.location.origin);
  events.onReady({ target: { playVideo() {} } });
  assert.match(statuses.at(-1)[0], /Starting/);
  timeout();
  assert.equal(statuses.at(-1)[1], true);
  await player.open("abcdefghijk", host, assert.fail, status, undefined, true);
  assert(first.removed);
  assert.equal(apiCalls, 1);
  assert.equal(new URL(host.frame.src).searchParams.has("enablejsapi"), false);
  events.onError({ data: 150 });
  player.stop();
  assert(host.frame.removed);
  assert.equal(timeout, null);
});

test("a failed controller script leaves a visible native player", async () => {
  const { createVideo } = await import("../src/services/youtube.js");
  const host = videoTarget();
  const player = createVideo({ pause() {} }, async () => {
    throw Error("blocked");
  });
  let stalled;
  await player.open("abcdefghijk", host, assert.fail, (_, value) => {
    stalled = value;
  });
  assert(stalled);
  assert(!host.frame.removed);
  player.stop();
  assert(host.frame.removed);
});

test("player Shuffle starts from idle and pause, then toggles in place while playing", async () => {
  const app = await fixture(["First", "Second", "Third"]);
  const { get, player, state } = app;
  const shuffle = get("shuffle");
  const audio = player.element;
  const start = shuffle.onclick();
  assert.equal(audio.paused, false);
  await start;
  assert.equal(state.shuffled, true);
  const first = state.current;
  player.pause();
  const restart = shuffle.onclick();
  assert.equal(audio.paused, false);
  await restart;
  assert.notEqual(state.current, first);
  const source = audio.src;
  audio.currentTime = 14;
  shuffle.onclick();
  assert.equal(state.shuffled, false);
  assert.equal(audio.src, source);
  assert.equal(audio.currentTime, 14);
  assert.equal(audio.paused, false);
  app.dispose();
});
