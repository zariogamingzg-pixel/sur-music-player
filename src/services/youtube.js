// A supplied YouTube video can be embedded even without Data API access.
export function videoID(value) {
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol)) return null;
    const host = url.hostname.replace(/^(www|m|music)\./, "");
    const [, route, segment] = url.pathname.split("/");
    let id;
    if (host === "youtu.be") id = route;
    if (host === "youtube.com") {
      if (route === "watch") id = url.searchParams.get("v");
      if (["embed", "shorts", "live"].includes(route)) id = segment;
    }
    return /^[\w-]{11}$/.test(id || "") ? id : null;
  } catch {
    return null;
  }
}

// VS Code Live Server serves the UI only. Keep production requests on the
// site's own origin and use the local Node server only for this preview.
export function createSearch(send = fetch, origin = globalThis.location?.origin) {
  const liveServer = ["http://127.0.0.1:5500", "http://localhost:5500"].includes(origin);
  const endpoint = liveServer ? "http://127.0.0.1:4173/api/youtube" : "/api/youtube";
  let controller;
  const cache = new Map();
  function cancel() {
    controller?.abort();
  }
  async function query(q, page = "") {
    cancel();
    const params = new URLSearchParams({ q, page }).toString();
    const hit = cache.get(params);
    if (hit?.until > Date.now()) return hit.data;
    controller = new AbortController();
    let res;
    try {
      res = await send(endpoint + "?" + params, {
        signal: controller.signal,
        cache: "no-store",
        credentials: "same-origin",
      });
    } catch (error) {
      if (liveServer && error.name !== "AbortError") {
        throw Error(
          "Live Server needs the SUR preview on port 4173. Run npm start in the project folder, then retry.",
        );
      }
      throw error;
    }
    if (res.status === 429) throw Error("YouTube search limit reached. Try again later.");
    if (res.status === 404)
      throw Error(
        "YouTube search endpoint missing (404) on " +
          (liveServer ? "port 4173" : origin || "this server") +
          ". Start the latest SUR server with npm start or check the Netlify deployment.",
      );
    if (res.status === 503)
      throw Error("YouTube search needs a server API key. Set YOUTUBE_API_KEY, then retry.");
    if (res.status === 403)
      throw Error("YouTube rejected the search. Check the server key and enable YouTube Data API v3.");
    if (res.status === 500)
      throw Error("SUR couldn’t run its YouTube search handler. Restart the SUR server and retry.");
    if (!res.ok) throw Error("YouTube search is unavailable.");
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data?.items)) throw Error("SUR’s YouTube search server returned an invalid response.");
    if (cache.size >= 20) cache.delete(cache.keys().next().value);
    cache.set(params, { data, until: Date.now() + 300000 });
    return data;
  }
  return { cancel, query };
}

export function playerError(code) {
  const message =
    {
      2: "YouTube couldn’t identify this video.",
      5: "The browser couldn’t play this video. Retry or choose another result.",
      100: "This video is private or no longer available.",
      101: "The owner doesn’t allow this video to play in embedded players.",
      150: "The owner doesn’t allow this video to play in embedded players.",
      153: "YouTube couldn’t identify this site. Open SUR in a regular browser tab that sends a site referrer.",
    }[code] || "YouTube couldn’t play this video here.";
  return code ? message + " (YouTube error " + code + ")" : message;
}

let loading;
function iframeAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!loading)
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timer = setTimeout(() => script.onerror(), 12000);
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer);
        resolve(window.YT);
      };
      script.onerror = () => {
        clearTimeout(timer);
        loading = null;
        script.remove();
        reject(Error("YouTube unavailable"));
      };
      script.src = "https://www.youtube.com/iframe_api";
      document.head.append(script);
    });
  return loading;
}

// Build the visible player in the tap handler. YouTube's own controls
// remain usable even if the optional JavaScript bridge never connects.
export function createVideo(local, load = iframeAPI, timers = globalThis) {
  let instance,
    frame,
    deadline,
    generation = 0;
  function stop() {
    generation++;
    timers.clearTimeout(deadline);
    try {
      instance?.destroy();
    } finally {
      instance = null;
      frame?.remove();
      frame = null;
    }
  }

  async function open(id, target, fail, status = () => {}, onPlaying = () => {}, manual = false) {
    stop();
    const token = generation;
    const active = () => generation === token;
    let started = false;
    function watch(message) {
      timers.clearTimeout(deadline);
      deadline = timers.setTimeout(() => {
        if (active() && !started) status(message, true);
      }, 10000);
    }
    function useControls() {
      if (!active() || started) return;
      timers.clearTimeout(deadline);
      status("Press Play inside the YouTube player. If it stays blank, try manual playback.", true);
    }
    local.pause();
    frame = target.ownerDocument.createElement("iframe");
    frame.title = "YouTube video player";
    frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    const url = new URL("https://www.youtube.com/embed/" + encodeURIComponent(id));
    url.searchParams.set("playsinline", "1");
    url.searchParams.set("controls", "1");
    if (!manual) {
      url.searchParams.set("enablejsapi", "1");
      url.searchParams.set("origin", target.ownerDocument.location.origin);
    }
    frame.src = url.href;
    target.replaceChildren(frame);
    if (manual) {
      status(
        "Manual playback · Press Play inside the video. If the frame stays blank, try this check in Chrome Guest mode.",
      );
      return;
    }
    watch("YouTube hasn’t connected. Press Play inside the video or try manual playback.");
    try {
      const api = await load();
      if (!active()) return;
      instance = new api.Player(frame, {
        events: {
          onReady(event) {
            if (!active() || started) return;
            status("YouTube connected. Starting playback…");
            watch("YouTube connected but playback hasn’t started. Try manual playback.");
            try {
              event.target.playVideo();
            } catch {
              useControls();
            }
          },
          onAutoplayBlocked: useControls,
          onStateChange(event) {
            if (!active()) return;
            if (event.data === 1) {
              started = true;
              timers.clearTimeout(deadline);
              status("");
              onPlaying();
            } else if (!started && event.data === 3) {
              status("Buffering video…");
            }
          },
          onError(event) {
            if (active()) {
              timers.clearTimeout(deadline);
              fail(event.data);
            }
          },
        },
      });
    } catch {
      useControls();
    }
  }
  return { open, stop };
}
