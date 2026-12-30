// Optional acceptance check. Supply Playwright Core and a local Chrome installation.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => {
      console.error(e);
      errors.push(e.message);
    });
    page.on("dialog", (d) => d.accept());
    await page.goto(process.env.SUR_URL || "http://127.0.0.1:4173/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    const click = (id) => page.locator("#" + id).click();
    const done = () => page.getByText("Done", { exact: true }).click();
    const fit = async () =>
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await fit();
    if (process.env.SUR_LIVE_EMBED === "manual") {
      await page.route("https://www.youtube.com/iframe_api", (route) => route.abort());
      await click("online");
      await page.getByText("Test YouTube playback", { exact: true }).click();
      await page.getByRole("button", { name: "Try manual playback" }).click();
      const frame = page.frameLocator("#video iframe");
      await frame
        .getByRole("button", { name: /^Play( video)?$/i })
        .first()
        .click({ timeout: 15000 });
      const video = page.frames().find((f) => f.url().includes("youtube.com/embed/"));
      assert(video);
      await video.waitForFunction(() => document.querySelector("video")?.currentTime > 1, null, {
        timeout: 15000,
      });
      await page.getByRole("button", { name: "Close video" }).click();
      assert.equal(await page.locator("#video iframe").count(), 0);
      assert.deepEqual(errors, []);
      console.log("PASS real manual YouTube playback without controller on", new URL(page.url()).origin);
      return;
    }
    if (process.env.SUR_LIVE_EMBED === "1") {
      await page.goto(new URL("/#youtube-check", page.url()).href);
      await page.reload();
      await page.getByText("Test YouTube playback", { exact: true }).click();
      await page.getByText(/Playback started/).waitFor({ timeout: 20000 });
      const video = page.frames().find((f) => f.url().includes("youtube.com/embed/"));
      assert(video);
      await video.waitForFunction(() => document.querySelector("video")?.currentTime > 1);
      await page.getByText("Back to results").click();
      assert.equal(await page.locator("#video iframe").count(), 0);
      assert.deepEqual(errors, []);
      console.log("PASS real YouTube playback and teardown on", new URL(page.url()).origin);
      return;
    }
    await click("online");
    // Opt-in only. This consumes one real search request on the configured project.
    if (process.env.SUR_LIVE_SEARCH === "1") {
      await page.reload();
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await click("online");
      const pending = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/youtube", {
        timeout: 20000,
      });
      await page.fill("#search", "60 bpm metronome");
      const response = await pending;
      assert.equal(response.status(), 200);
      await page.locator(".video-title").first().waitFor();
      console.log(
        "PASS live search",
        new URL(page.url()).origin,
        "via",
        new URL(response.url()).origin,
        await page.locator(".video-title").count(),
        "results",
      );
      assert.deepEqual(errors, []);
      return;
    }
    await page.route("**/api/youtube?*", (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
    await page.fill("#search", "A & B");
    await page.getByText(/needs a server API key/).waitFor();
    assert.equal(await page.locator("#youtube a").count(), 0);
    await page.fill("#search", "https://youtu.be/abcdefghijk");
    await page.getByText("Play video in SUR").waitFor();
    await click("local");
    // Silent MPEG-1 Layer III frames, 128 kbps at 44.1 kHz.
    const frame = Buffer.alloc(417);
    frame.set([255, 251, 144, 0]);
    const buffer = Buffer.concat(Array(500).fill(frame));
    await page.setInputFiles(
      "#files",
      ["First", "Second", "Third"].map((name) => ({
        name: "Test - " + name + ".mp3",
        mimeType: "audio/mpeg",
        buffer,
      })),
    );
    await page.getByText("3 tracks", { exact: true }).waitFor();
    await click("start-shuffle");
    await page.waitForFunction(() => document.querySelector("#audio").currentTime > 0.2);
    await page.route("**/api/youtube?*", (route) =>
      route.fulfill({
        json: {
          items: [
            { title: "Unavailable upload", id: "00000000000", channel: "Other" },
            { title: "Test result", id: "abcdefghijk", channel: "Fixture", duration: "PT3M15S" },
          ],
        },
      }),
    );
    await page.route("https://www.youtube.com/embed/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<button>Start test video</button>" }),
    );
    await page.route("https://www.youtube.com/iframe_api", (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: `
      window.YT={Player:class {
        constructor(target,options){
          this.target=target;
          if(target.src.includes("/embed/00000000000")){
            queueMicrotask(()=>options.events.onError({data:150}));
            return;
          }
          queueMicrotask(()=>options.events.onAutoplayBlocked());
        }
        destroy(){this.target.remove();}
      }};
      window.onYouTubeIframeAPIReady();
    `,
      }),
    );
    await click("online");
    await page.fill("#search", "test");
    await page.getByText("Bookmark", { exact: true }).last().click();
    await page.getByText("Unavailable upload").click();
    await page.getByText(/YouTube error 150/).waitFor();
    await page.locator("#video").getByText("Test YouTube playback").waitFor();
    assert.equal(await page.locator(".result.unavailable").count(), 1);
    await page.locator("#video .alternative").filter({ hasText: "Test result" }).click();
    assert.equal(await page.locator("#youtube a, #video a").count(), 0);
    await page.getByRole("button", { name: "Try manual playback" }).click();
    await page.frameLocator("#video iframe").getByText("Start test video").click();
    assert.equal(await page.locator("#video iframe").count(), 1);
    assert(!new URL(await page.locator("#video iframe").getAttribute("src")).searchParams.has("enablejsapi"));
    assert(await page.locator("#audio").evaluate((el) => el.paused));
    await page.getByRole("button", { name: "Close video" }).click();
    assert.equal(await page.locator("#video iframe").count(), 0);
    await page.locator(".video-title").last().waitFor();
    await click("local");
    await click("online");
    await page.getByText("Unsave").waitFor();
    await click("local");
    await click("shuffle");
    await page.waitForFunction(() => !document.querySelector("#audio").paused);
    await click("play");
    const title = await page.textContent("#playing-title");
    await page.press("#playing", "Enter");
    await click("like");
    await click("lyrics");
    await page.click("#sheet summary");
    await page.fill("#sheet textarea", "[00:00.00]First line\n[00:04.00]Next line");
    await page.getByText("Save lyrics").click();
    await page.waitForSelector(".lines .active");
    await done();
    await click("queue");
    await page.getByLabel("Move down").first().click();
    await done();
    await click("minimise");
    await click("settings");
    await page.getByLabel("Theme").selectOption("dark");
    await done();
    const track = page.locator(".track:not(.current) .track-main").first();
    await track.hover();
    assert.equal(await track.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
    assert.equal(await track.evaluate((el) => getComputedStyle(el).color), "rgb(250, 250, 250)");
    await page.locator(".track .more").first().click();
    await page.locator("#sheet .remove").click();
    await page.locator("#delete-dialog button[value=cancel]").click();
    await click("replay");
    await done();
    await click("browse");
    await done();
    await click("new-playlist");
    await page.fill("#playlist-name", "Travel");
    await page.click("#playlist-form button[type=submit]");
    await page.getByText("Edit playlist").click();
    await page.locator("#sheet input[type=checkbox]").first().check();
    await page.getByText("Apply selection").click();
    await page.locator("#sheet .line").first().waitFor();
    await done();
    await fit();
    for (const width of [320, 375, 768, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      await fit();
    }
    await page.waitForTimeout(500);
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction((t) => document.querySelector("#playing-title").textContent === t, title);
    assert(await page.locator("#audio").evaluate((el) => el.paused));
    await click("play");
    await page.waitForFunction(() => document.querySelector("#audio").currentTime > 0.5);
    await click("settings");
    await page.getByLabel("Crossfade").selectOption("2");
    await done();
    await page.locator("#seek").evaluate((el) => {
      el.value = 76;
      el.dispatchEvent(new Event("input"));
    });
    await page.waitForFunction((t) => document.querySelector("#playing-title").textContent !== t, title);
    assert.equal(await page.locator("#play").getAttribute("aria-label"), "Pause");
    assert(
      await page.locator("#audio").evaluate((el) => !el.paused && !el.ended),
      "incoming track must start before outgoing track ends",
    );
    await click("play");
    assert.equal(await page.locator("#play").getAttribute("aria-label"), "Play");
    await page.getByText("All songs", { exact: true }).first().click();
    await page.setInputFiles("#files", {
      name: "Broken.mp3",
      mimeType: "audio/mpeg",
      buffer: Buffer.alloc(400),
    });
    await page.getByRole("button", { name: /^Play Broken/ }).click();
    await page.waitForFunction(
      () =>
        document.querySelector("#playing-title").textContent !== "Broken" &&
        document.querySelector("#play").getAttribute("aria-label") === "Pause",
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS Chrome: in-app search states, simulated YouTube search/bookmark/handoff, import, shuffle, keyboard, lyrics, queue, theme, Replay, playlist, viewport fit, offline restore/resume, crossfade handoff, corrupt file skip",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
