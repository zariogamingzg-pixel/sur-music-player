// Loopback preview, including the same search handler used on Netlify.
const { parseEnv } = require("node:util");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
// Local preview only. An explicit country code overrides the local time-zone hint.
const country =
  process.env.SUR_REGION ||
  (Intl.DateTimeFormat().resolvedOptions().timeZone === "Africa/Johannesburg" ? "ZA" : undefined);
const port = Number(process.env.PORT || 4173);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
async function readKey() {
  if (process.env.YOUTUBE_API_KEY) return process.env.YOUTUBE_API_KEY.trim();
  try {
    const env = parseEnv(await fs.readFile(path.join(root, ".env"), "utf8"));
    return env.YOUTUBE_API_KEY?.trim();
  } catch {
    return undefined;
  }
}

const liveOrigins = new Set(["http://127.0.0.1:5500", "http://localhost:5500"]);

function createPreview(key = readKey, send = fetch) {
  let windowStart = Date.now(),
    count = 0;
  return http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      if (pathname === "/api/youtube") {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Content-Type", "application/json");
        const { origin, "sec-fetch-site": site } = request.headers;
        if (liveOrigins.has(origin)) {
          response.setHeader("Access-Control-Allow-Origin", origin);
          response.setHeader("Vary", "Origin");
        } else if (
          (origin && origin !== "http://" + request.headers.host) ||
          (site && site !== "same-origin" && site !== "none")
        ) {
          response.writeHead(403).end("{}");
          return;
        }
        if (Date.now() - windowStart >= 60000) {
          windowStart = Date.now();
          count = 0;
        }
        if (++count > 12) {
          response.writeHead(429).end("{}");
          return;
        }
        const { search } = await import("../netlify/functions/youtube.mjs");
        const result = await search(
          new Request(new URL(request.url, "http://localhost"), { method: request.method }),
          await key(),
          send,
          country,
        );
        response.writeHead(result.status).end(await result.text());
        return;
      }
      const file = path.resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
      if (
        !file.startsWith(root + path.sep) ||
        !mime[path.extname(file)] ||
        pathname.split("/").some((part) => part.startsWith("."))
      ) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      const data = await fs.readFile(file);
      response.writeHead(200, { "Content-Type": mime[path.extname(file)], "Cache-Control": "no-cache" });
      response.end(data);
    } catch {
      if (response.getHeader("Content-Type") === "application/json") {
        response.writeHead(500).end("{}");
        return;
      }
      response.writeHead(404);
      response.end("Not found");
    }
  });
}
module.exports = { createPreview };
if (require.main === module)
  createPreview().listen(port, "127.0.0.1", () => console.log(`Sur preview: http://127.0.0.1:${port}`));
