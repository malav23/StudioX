// Sources for clipping, through yt-dlp (run by uv, no API key): search YouTube, read a video's
// details and captions (word timings, nothing downloaded), and download only the parts we clip.
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { run } from "../../core/ffmpeg.js";

export interface SourceVideo {
  id: string;
  url: string;
  title: string;
  channel: string;
  duration: number;
  views: number;
  thumbnail: string | null;
}

export interface TWord {
  start: number;
  end: number;
  text: string;
}

const ytdlp = (args: string[], opts: { signal?: AbortSignal } = {}) =>
  run("uv", ["run", "--quiet", "--with", "yt-dlp", "yt-dlp", "--no-warnings", "--no-playlist", ...args], opts).then((r) => r.stdout.toString());

function toSource(d: any): SourceVideo {
  const id = d.id ?? "";
  const url = d.webpage_url ?? d.url ?? (id ? `https://www.youtube.com/watch?v=${id}` : "");
  const thumbs: { url: string; width?: number }[] = d.thumbnails ?? [];
  return {
    id,
    url,
    title: d.title ?? "Untitled",
    channel: d.channel ?? d.uploader ?? "",
    duration: d.duration ?? 0,
    views: d.view_count ?? 0,
    thumbnail: d.thumbnail ?? thumbs.filter((t) => (t.width ?? 0) >= 320).at(0)?.url ?? thumbs.at(-1)?.url ?? (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null),
  };
}

/** Search YouTube. Fast: metadata only. */
export async function searchYouTube(query: string, n: number, signal?: AbortSignal): Promise<SourceVideo[]> {
  const out = await ytdlp([`ytsearch${n}:${query}`, "--flat-playlist", "--dump-json"], { signal });
  return out
    .split("\n")
    .filter((l) => l.trim().startsWith("{"))
    .map((l) => toSource(JSON.parse(l)));
}

export async function videoInfo(url: string, signal?: AbortSignal): Promise<SourceVideo> {
  const out = await ytdlp([url, "--skip-download", "--dump-json"], { signal });
  return toSource(JSON.parse(out.trim().split("\n").filter((l) => l.startsWith("{")).at(-1)!));
}

/** The video's own captions with word timings (YouTube json3). null when it has none. */
export async function fetchCaptions(url: string, dir: string, signal?: AbortSignal): Promise<TWord[] | null> {
  await mkdir(dir, { recursive: true });
  try {
    await ytdlp([url, "--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", "en.*,en", "--sub-format", "json3", "-o", join(dir, "subs.%(ext)s")], { signal });
  } catch {
    return null;
  }
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json3")).sort((a, b) => score(b) - score(a));
  if (!files.length) return null;
  const data = JSON.parse(await readFile(join(dir, files[0]), "utf8"));
  const words: TWord[] = [];
  for (const ev of data.events ?? []) {
    if (!ev.segs) continue;
    const segs = ev.segs.filter((s: any) => s.utf8 && s.utf8.trim() && s.utf8 !== "\n");
    segs.forEach((s: any, i: number) => {
      const start = (ev.tStartMs + (s.tOffsetMs ?? 0)) / 1000;
      const next = segs[i + 1];
      const end = next ? (ev.tStartMs + (next.tOffsetMs ?? 0)) / 1000 : (ev.tStartMs + (ev.dDurationMs ?? 800)) / 1000;
      for (const t of s.utf8.trim().split(/\s+/)) words.push({ start, end: Math.max(end, start + 0.05), text: t });
    });
  }
  // Auto captions overlap events; keep time order and drop exact repeats.
  words.sort((a, b) => a.start - b.start);
  return words.filter((w, i) => !(i && w.start === words[i - 1].start && w.text === words[i - 1].text));
}

/** Prefer creator captions (en.json3) over the auto track (en-orig / en-*), then any English. */
function score(f: string) {
  return f.endsWith(".en.json3") ? 3 : f.includes(".en-orig.") ? 2 : 1;
}

/** Download only [start, end] of a video (plus nothing else). */
export async function downloadSection(url: string, start: number, end: number, out: string, signal?: AbortSignal): Promise<void> {
  await ytdlp(
    [
      url,
      "--download-sections",
      `*${start.toFixed(2)}-${end.toFixed(2)}`,
      "--force-keyframes-at-cuts",
      "-f",
      "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080]/b",
      "--merge-output-format",
      "mp4",
      "-o",
      out,
    ],
    { signal },
  );
}
