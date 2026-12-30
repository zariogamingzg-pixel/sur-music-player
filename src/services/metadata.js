// Bounded ID3v2.3/4 reader. Ignore unsupported frames and retain filename defaults.
const tags = {
  TIT2: "title",
  TPE1: "artist",
  TPE2: "albumArtist",
  TALB: "album",
  TCON: "genre",
  TYER: "year",
  TDRC: "year",
  TRCK: "number",
};
function size(bytes, sync) {
  return bytes.reduce((n, b) => n * (sync ? 128 : 256) + b, 0);
}
function decode(bytes, encoding) {
  const charset = ["latin1", bytes[0] === 254 ? "utf-16be" : "utf-16le", "utf-16be", "utf-8"][encoding];
  return new TextDecoder(charset).decode(bytes).replace(/\0/g, "").trim();
}
function after(bytes, start, encoding) {
  const step = encoding === 1 || encoding === 2 ? 2 : 1;
  for (let i = start; i < bytes.length; i += step) {
    if (!bytes[i] && (step === 1 || !bytes[i + 1])) return i + step;
  }
  return bytes.length;
}
export function parseTags(data) {
  const result = {};
  if (decode(data.slice(0, 3), 0) !== "ID3" || ![3, 4].includes(data[3]) || data[5] & 192) return result;
  const end = Math.min(data.length, 10 + size(data.subarray(6, 10), true));
  for (let i = 10; i + 10 <= end;) {
    const name = decode(data.subarray(i, i + 4), 0);
    const length = size(data.subarray(i + 4, i + 8), data[3] === 4);
    const flags = data[i + 9];
    i += 10;
    if (!length || i + length > end) break;
    const frame = data.subarray(i, i + length);
    i += length;
    if (flags) continue;
    const encoding = frame[0];
    if (Object.hasOwn(tags, name)) {
      const value = decode(frame.subarray(1, 4096), encoding);
      if (value) result[tags[name]] = value;
    }
    if (name === "USLT")
      result.embedded = decode(frame.subarray(after(frame, 4, encoding), 500000), encoding);
    if (name === "APIC" && !result.art) {
      const start = after(frame, 1, 0);
      const bytes = frame.subarray(after(frame, start + 1, encoding));
      const type = bytes[0] === 255 ? "image/jpeg" : bytes[0] === 137 ? "image/png" : "";
      if (type && bytes.length <= 2000000 && typeof btoa === "function") {
        let binary = "";
        for (let j = 0; j < bytes.length; j += 8192)
          binary += String.fromCharCode(...bytes.subarray(j, j + 8192));
        result.art = "data:" + type + ";base64," + btoa(binary);
      }
    }
  }
  return result;
}

async function readTags(blob) {
  if (!blob) return {};
  try {
    const header = new Uint8Array(await blob.slice(0, 10).arrayBuffer());
    if (header[0] !== 73) return {};
    const limit = Math.min(4000000, 10 + size(header.subarray(6, 10), true));
    return parseTags(new Uint8Array(await blob.slice(0, limit).arrayBuffer()));
  } catch {
    return {};
  }
}

export async function metadata(blob) {
  let timer;
  try {
    return await Promise.race([
      readTags(blob),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({}), 2500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function duration(blob) {
  if (!globalThis.Audio || !blob) return Promise.resolve();
  return new Promise((resolve) => {
    const probe = new Audio();
    const url = URL.createObjectURL(blob);
    const timer = setTimeout(done, 3000);
    function done() {
      clearTimeout(timer);
      probe.onloadedmetadata = probe.onerror = null;
      resolve(Number.isFinite(probe.duration) ? probe.duration : undefined);
      probe.removeAttribute("src");
      probe.load();
      URL.revokeObjectURL(url);
    }
    probe.onloadedmetadata = probe.onerror = done;
    probe.preload = "metadata";
    probe.src = url;
  });
}
