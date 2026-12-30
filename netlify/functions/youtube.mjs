export const config = {
  path: "/api/youtube",
  rateLimit: { windowLimit: 12, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export default (request, context) =>
  search(request, process.env.YOUTUBE_API_KEY, fetch, context?.geo?.country?.code);

// YouTube exposes player dimensions and duration, but no Shorts flag.
function regularVideo(video, title) {
  if (/#(?:yt|youtube)?shorts\b/i.test(title)) return false;
  const duration = video.contentDetails?.duration;
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(duration);
  if (/^P[1-9]\d*D/.test(duration)) return true;
  if (!match) return false;
  const [, hours = 0, minutes = 0, seconds = 0] = match;
  if (hours * 3600 + minutes * 60 + Number(seconds) > 180) return true;
  const width = Number(video.player?.embedWidth);
  const height = Number(video.player?.embedHeight);
  return height > 0 && width > height;
}

function available(video, region) {
  if (video.status?.embeddable === false || video.status?.privacyStatus === "private") return false;
  const details = video.contentDetails;
  if (details?.contentRating?.ytRating === "ytAgeRestricted") return false;
  const restrictions = details?.regionRestriction;
  if (restrictions?.allowed?.length === 0) return false;
  if (!region || !restrictions) return true;
  if (restrictions.allowed) return restrictions.allowed.includes(region);
  return !restrictions.blocked?.includes(region);
}

export async function search(request, key, send, country) {
  const region = /^[A-Z]{2}$/.test(country || "") ? country : undefined;
  const json = (body, status = 200) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "GET") return json({}, 405);
  const params = new URL(request.url).searchParams;
  const q = params.get("q")?.trim();
  const pageToken = params.get("page") || "";
  if (!q || q.length > 150 || !/^[\w=-]{0,256}$/.test(pageToken)) return json({}, 400);
  if (!key) return json({}, 503);
  async function api(endpoint, query) {
    const response = await send(
      "https://www.googleapis.com/youtube/v3/" + endpoint + "?" + new URLSearchParams(query),
      {
        headers: { "X-Goog-Api-Key": key },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      const reason = problem?.error?.errors?.[0]?.reason;
      if (response.status === 429 || /quota|limit/i.test(reason || "")) throw 429;
      throw response.status;
    }
    return response.json();
  }
  try {
    const data = await api("search", {
      part: "snippet",
      type: "video",
      videoEmbeddable: "true",
      videoSyndicated: "true",
      videoCategoryId: "10",
      ...(region && { regionCode: region }),
      maxResults: "20",
      q,
      ...(pageToken && { pageToken }),
    });
    const items = data.items.map(({ id, snippet }) => ({
      id: id.videoId,
      title: snippet.title,
      channel: snippet.channelTitle,
      image: snippet.thumbnails.medium?.url || snippet.thumbnails.default.url,
    }));
    if (items.length) {
      const details = await api("videos", {
        part: "contentDetails,status,player",
        maxWidth: "640",
        id: items.map((v) => v.id).join(","),
      });
      if (!Array.isArray(details?.items)) return json({}, 502);
      const byId = new Map(details.items.map((video) => [video.id, video]));
      const eligible = items.filter((item) => {
        const info = byId.get(item.id);
        if (!info || !available(info, region) || !regularVideo(info, item.title)) return false;
        item.duration = info.contentDetails?.duration;
        return true;
      });
      return json({ items: eligible, next: data.nextPageToken });
    }
    return json({ items, next: data.nextPageToken });
  } catch (status) {
    return json({}, status === 429 ? 429 : [400, 401, 403].includes(status) ? 403 : 502);
  }
}
