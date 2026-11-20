// Clipping: long videos → finished short clips.
//   From a link:  one video → the best N moments → clips in a look (pacing + captions).
//   From a topic: topic + objective → YouTube search → the best moments across the top results → clips.
// Each clip is a real Studiox project (trimmed, reframed, styled by the editor engine), rendered to MP4,
// optionally finished with subtle captions.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { z } from "zod";
import { ffmpeg, probe } from "../../core/ffmpeg.js";
import { jobs } from "../../core/jobs.js";
import { analyzeMedia, importMedia } from "../../core/media.js";
import { ProjectStore } from "../../core/project.js";
import { render } from "../../core/render.js";
import { timelineDuration, timelineWords, uid } from "../../core/shared/timeline.js";
import { captionFile, captionOverlay, needsTwoPass } from "../captions/index.js";
import { ModuleError, type ModuleContext, type StudioModule } from "../types.js";
import { activeFinder, findMoments, type FinderId } from "./find.js";
import { editOps, LOOKS, PACING, type PacingId } from "./styles.js";
import { listStyles } from "../captions/index.js";
import { briefFor, isVideoLink, readWebsite, type SiteBrief, type SiteInfo } from "./website.js";
import { downloadSection, fetchCaptions, searchYouTube, videoInfo, type SourceVideo, type TWord } from "./youtube.js";

export const LENGTHS = {
  short: { min: 15, max: 35, label: "15–35s" },
  medium: { min: 30, max: 60, label: "30–60s" },
  long: { min: 55, max: 90, label: "55–90s" },
} as const;
export type LengthId = keyof typeof LENGTHS;

export interface ClipRequest {
  /** link: clip one video. topic: search YouTube. website: read the site, then search YouTube for what it's about. */
  mode: "link" | "topic" | "website";
  url?: string;
  topic?: string;
  objective?: string;
  count: number;
  length: LengthId;
  /** A look from LOOKS: pacing + caption style + grade. */
  look: string;
  /** Override the look's pacing. */
  pacing?: PacingId;
  /** Override the look's captions: a subtle style name, or "none". */
  captions?: string;
  aspect?: "9:16" | "1:1" | "16:9";
}

export interface Clip {
  id: string;
  sourceId: string;
  start: number;
  end: number;
  title: string;
  hook: string | null;
  reason: string;
  score: number;
  status: "queued" | "rendering" | "done" | "error";
  stage?: string;
  /** Files relative to the run folder. */
  video?: string;
  thumb?: string;
  duration?: number;
  error?: string;
}

export interface ClipRun {
  id: string;
  createdAt: string;
  request: ClipRequest;
  status: "running" | "done" | "error";
  stage: string;
  progress: number;
  error?: string;
  finder?: FinderId;
  sources: SourceVideo[];
  /** Website mode: the page that was read and the brief made from it. */
  site?: Omit<SiteInfo, "text" | "headings">;
  brief?: SiteBrief;
  clips: Clip[];
}

// ---------------------------------------------------------------- persistence

const locks = new WeakMap<object, Promise<unknown>>();
async function withRuns<T>(ctx: ModuleContext, fn: (runs: ClipRun[]) => T | Promise<T>): Promise<T> {
  const prev = locks.get(ctx.store) ?? Promise.resolve();
  const next = prev.then(async () => {
    const file = join(await ctx.dataDir(), "runs.json");
    const runs: ClipRun[] = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : [];
    const out = await fn(runs);
    await writeFile(file, JSON.stringify(runs, null, 1));
    return out;
  });
  locks.set(ctx.store, next.catch(() => {}));
  return next;
}

/** Runs working in this process. A "running" run that isn't here was cut off by a restart. */
const active = new Set<string>();

export const listRuns = (ctx: ModuleContext) =>
  withRuns(ctx, (runs) => {
    for (const r of runs)
      if (r.status === "running" && !active.has(r.id)) {
        Object.assign(r, { status: "error", stage: "Interrupted", error: "Studiox stopped before this finished. Start it again to remake these clips." });
        for (const c of r.clips) if (c.status !== "done") Object.assign(c, { status: "error", error: c.error ?? "interrupted" });
      }
    return runs.slice();
  });

async function update(ctx: ModuleContext, id: string, f: (r: ClipRun) => void): Promise<ClipRun> {
  const run = await withRuns(ctx, (runs) => {
    const r = runs.find((x) => x.id === id);
    if (!r) throw new ModuleError(`no run ${id}`, 404);
    f(r);
    return structuredClone(r);
  });
  ctx.emit("run", run);
  return run;
}

const hostOf = (u: string) => {
  try {
    return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

// ---------------------------------------------------------------- pipeline

export async function startRun(ctx: ModuleContext, req: ClipRequest): Promise<{ run: ClipRun; done: Promise<ClipRun> }> {
  const count = Math.max(1, Math.min(10, Math.round(req.count || 3)));
  const length = LENGTHS[req.length] ? req.length : "medium";
  const look = LOOKS.find((l) => l.id === req.look) ?? LOOKS[0];
  if (req.captions && req.captions !== "none" && !(await listStyles()).some((s) => s.name === req.captions)) throw new ModuleError(`unknown caption style "${req.captions}"`);
  if ((req.mode === "link" || req.mode === "website") && !req.url?.trim()) throw new ModuleError("Paste a video link or a website");
  // A non-video URL sent as a "link" is a website to research.
  if (req.mode === "link" && !isVideoLink(req.url!)) req = { ...req, mode: "website" };
  if (req.mode === "topic" && !req.topic?.trim()) throw new ModuleError("Add a topic to search for");
  const request: ClipRequest = {
    ...req,
    count,
    length,
    look: look.id,
    pacing: PACING.some((p) => p.id === req.pacing) ? req.pacing : look.pacing,
    captions: req.captions || look.captions || "none",
    aspect: req.aspect ?? "9:16",
  };

  const run: ClipRun = { id: uid("run"), createdAt: new Date().toISOString(), request, status: "running", stage: "Starting", progress: 0.01, sources: [], clips: [] };
  active.add(run.id);
  await withRuns(ctx, (runs) => void runs.unshift(run));
  ctx.emit("run", run);

  const label =
    request.mode === "link" ? "Clipping a video" : request.mode === "website" ? `Clipping for ${hostOf(request.url!)}` : `Clipping “${request.topic!.slice(0, 32)}”`;
  const done = jobs
    .run("clips", label, (update_) => pipeline(ctx, run.id, request, update_))
    .catch((err) => update(ctx, run.id, (r) => Object.assign(r, { status: "error", error: err instanceof Error ? err.message : String(err), stage: "Failed" })))
    .finally(() => active.delete(run.id));
  return { run, done };
}

async function pipeline(ctx: ModuleContext, id: string, req: ClipRequest, job: (p: number, d?: string) => void): Promise<ClipRun> {
  const dir = join(await ctx.dataDir(), id);
  await mkdir(dir, { recursive: true });
  const stage = async (progress: number, text: string, extra?: (r: ClipRun) => void) => {
    job(progress, text);
    await update(ctx, id, (r) => {
      r.stage = text;
      r.progress = progress;
      extra?.(r);
    });
  };
  const { min, max } = LENGTHS[req.length];

  // 1. Sources
  let sources: SourceVideo[];
  if (req.mode === "link") {
    await stage(0.03, "Reading the video");
    sources = [await videoInfo(req.url!)];
  } else {
    let queries = [[req.topic, req.objective].filter(Boolean).join(" ")];
    if (req.mode === "website") {
      await stage(0.02, `Reading ${hostOf(req.url!)}`);
      const site = await readWebsite(req.url!);
      await stage(0.04, "Working out what the site is about");
      const brief = await briefFor(site, req.objective);
      const { text: _t, headings: _h, ...siteCard } = site;
      // From here on the run behaves like a topic run built from the site.
      req = { ...req, topic: brief.topic, objective: brief.objective };
      queries = brief.queries;
      await stage(0.05, `Searching YouTube: ${queries.map((q) => `“${q}”`).join(", ")}`, (r) => Object.assign(r, { site: siteCard, brief }));
    } else {
      await stage(0.03, "Searching YouTube");
    }
    // Several searches: take results round-robin so every angle is represented, no duplicates.
    const lists = await Promise.all(queries.map((q) => searchYouTube(q, 10).catch(() => [] as SourceVideo[])));
    const seen = new Set<string>();
    const merged: SourceVideo[] = [];
    for (let i = 0; i < 10; i++)
      for (const l of lists) {
        const v = l[i];
        if (v && !seen.has(v.id)) {
          seen.add(v.id);
          merged.push(v);
        }
      }
    const usable = merged.filter((v) => v.duration >= 120 && v.duration <= 3 * 3600);
    sources = (usable.length ? usable : merged).slice(0, Math.min(6, Math.ceil(req.count / 2) + 2 + (queries.length > 1 ? 1 : 0)));
    if (!sources.length) throw new Error(`YouTube returned nothing for ${queries.map((q) => `“${q}”`).join(", ")}`);
  }
  await stage(0.08, `Reading ${sources.length === 1 ? "the transcript" : `${sources.length} transcripts`}`, (r) => (r.sources = sources));

  // 2. Transcripts: the video's own captions (word timings, nothing downloaded).
  //    We never download a whole video or its whole audio; only the clipped seconds are fetched later.
  const withWords: { video: SourceVideo; words: TWord[] }[] = [];
  for (const [i, v] of sources.entries()) {
    const words = await fetchCaptions(v.url, join(dir, "sources", v.id || String(i)));
    if (words?.length) withWords.push({ video: v, words });
  }
  if (!withWords.length)
    throw new Error(req.mode === "link" ? "This video has no captions to read, so its moments can't be found without downloading it in full." : "None of the videos found have captions to read. Try a broader topic.");
  if (req.mode !== "link" && withWords.length < sources.length)
    await stage(0.26, `Skipped ${sources.length - withWords.length} video${sources.length - withWords.length === 1 ? "" : "s"} without captions`, (r) => (r.sources = withWords.map((w) => w.video)));

  // 3. Moments
  await stage(0.28, activeFinder() === "local" ? "Scoring moments" : "Finding the best moments");
  const { finder, moments } = await findMoments({ sources: withWords, count: req.count, minLen: min, maxLen: max, topic: req.topic, objective: req.objective });
  if (!moments.length) throw new Error(`No ${LENGTHS[req.length].label} moments found. Try a different length.`);
  const clips: Clip[] = moments.map((m) => ({ id: uid("c"), ...m, status: "queued" }));
  await stage(0.32, `Found ${clips.length} moment${clips.length === 1 ? "" : "s"}`, (r) => {
    r.finder = finder;
    r.clips = clips;
  });

  // 4. Make each clip
  const look = LOOKS.find((l) => l.id === req.look)!;
  const captionStyle = req.captions && req.captions !== "none" ? req.captions : null;
  const share = 0.66 / clips.length;
  // Start every clip's download now (3 at a time) so the network works while clips render one by one.
  const PAD = 1;
  const queue = clips.map((c) => ({ c, start: Math.max(0, c.start - PAD) }));
  const downloads = new Map<string, Promise<string>>();
  let slots = 3;
  const waiting: (() => void)[] = [];
  const slot = async () => {
    if (slots > 0) return void slots--;
    await new Promise<void>((r) => waiting.push(r));
  };
  const release = () => (waiting.length ? waiting.shift()!() : void slots++);
  for (const { c, start } of queue) {
    const src = sources.find((s) => s.id === c.sourceId)!;
    const cdir = join(dir, c.id);
    const file = join(cdir, "source.mp4");
    const p = (async () => {
      await slot();
      try {
        await mkdir(cdir, { recursive: true });
        await downloadSection(src.url, start, c.end + PAD, file);
        return file;
      } finally {
        release();
      }
    })();
    p.catch(() => {}); // awaited (and reported) in the loop below
    downloads.set(c.id, p);
  }
  for (const [n, c] of clips.entries()) {
    const base = 0.32 + n * share;
    const setClip = (patch: Partial<Clip>, text: string, p = 0) =>
      stage(base + share * p, `Clip ${n + 1} of ${clips.length}: ${text}`, (r) => Object.assign(r.clips.find((x) => x.id === c.id)!, patch, { stage: text }));
    try {
      const cdir = join(dir, c.id);
      const pad = PAD;
      const a = Math.max(0, c.start - pad);
      await setClip({ status: "rendering" }, "downloading", 0.05);
      const file = await downloads.get(c.id)!;

      await setClip({}, "transcribing", 0.3);
      const store = await ProjectStore.create(cdir, c.title);
      const [asset] = await importMedia(store, [file], { role: "main", origin: "agent" });
      await analyzeMedia(store, asset.id, { steps: ["waveform", "silences", "transcript"] });

      await setClip({}, `editing (${req.pacing} pacing)`, 0.55);
      const project = await store.load();
      const dur = (await probe(file)).duration;
      const clipId = project.clips[0].id;
      const ops = editOps({ pacing: req.pacing ?? look.pacing, look, aspect: req.aspect ?? "9:16", hook: c.hook });
      await store.edit([{ op: "trim_clip", id: clipId, in: Math.min(pad, c.start - a), out: Math.min(dur, c.end - a) }, ...ops], "agent", `Look: ${look.name}`);

      let video = join(cdir, "clip.mp4");
      const words = async () => {
        const { transcripts } = await store.context();
        return timelineWords(await store.load(), transcripts).map((w) => ({ text: w.word.text.trim(), start: w.start, end: w.end }));
      };
      if (!captionStyle) {
        await setClip({}, "rendering", 0.7);
        await render(store, { out: video, quality: "standard" });
      } else if (!(await needsTwoPass(captionStyle))) {
        // One encode: subtle reads a quick half-size draft, draws only its caption layer, and our final
        // render burns that layer in. No second full-quality encode.
        await setClip({}, "reading the frames", 0.62);
        const p = await store.load();
        const draft = join(cdir, "draft.mp4");
        await render(store, { out: draft, quality: "draft", scale: 0.5 });
        await setClip({}, `captions (${captionStyle})`, 0.7);
        const { overlay } = await captionOverlay({ draft, width: p.settings.width, height: p.settings.height, style: captionStyle, words: await words(), work: join(cdir, "subtle") });
        await setClip({}, "rendering", 0.86);
        video = join(cdir, "clip.captioned.mp4");
        await render(store, { out: video, quality: "standard", overlay });
        await rm(draft, { force: true });
      } else {
        // Styles with extra layers (behind the speaker, frosted glass) keep subtle's own composite.
        await setClip({}, "rendering", 0.7);
        const base = join(cdir, "clip.mp4");
        await render(store, { out: base, quality: "standard" });
        await setClip({}, `captions (${captionStyle})`, 0.85);
        video = join(cdir, "clip.captioned.mp4");
        await captionFile({ input: base, output: video, style: captionStyle, words: await words(), work: join(cdir, "subtle") });
      }
      const thumb = join(cdir, "thumb.jpg");
      await ffmpeg(["-y", "-v", "error", "-ss", "0.8", "-i", video, "-frames:v", "1", "-vf", "scale=360:-2", thumb]);
      const runDir = dir;
      await setClip({ status: "done", video: relative(runDir, video), thumb: relative(runDir, thumb), duration: timelineDuration(await store.load()) }, "done", 1);
      store.close();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Engine errors end with the useful line (the traceback's last line); keep that, not the first.
      const lines = msg.split("\n").map((l) => l.trim()).filter(Boolean);
      await setClip({ status: "error", error: (lines.length > 1 ? `${lines[0]} … ${lines[lines.length - 1]}` : msg).slice(0, 300) }, "failed", 1);
    }
  }

  const ok = (await listRuns(ctx)).find((r) => r.id === id)!.clips.filter((c) => c.status === "done").length;
  return update(ctx, id, (r) => Object.assign(r, { status: ok ? "done" : "error", stage: ok ? `${ok} clip${ok === 1 ? "" : "s"} ready` : "No clips could be made", progress: 1, error: ok ? undefined : "Every clip failed; see each clip for the reason" }));
}

// ---------------------------------------------------------------- module

export const clipsModule: StudioModule = {
  id: "clips",
  title: "Clips",
  summary: "Turn a long video, or a topic searched on YouTube, into finished short clips.",

  async route(ctx, req) {
    const { method, path } = req;
    if (path === "/options" && method === "GET")
      return {
        json: {
          looks: LOOKS.map(({ id, name, forWhat, pacing, captions }) => ({ id, name, forWhat, pacing, captions })),
          pacing: PACING.map(({ id, name, detail }) => ({ id, name, detail })),
          lengths: Object.entries(LENGTHS).map(([id, l]) => ({ id, label: l.label })),
          finder: activeFinder(),
        },
      };
    if (path === "/runs" && method === "GET") return { json: await listRuns(ctx) };
    if (path === "/runs" && method === "POST") return { json: (await startRun(ctx, await req.body<ClipRequest>())).run };
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/runs\/(run\w+)$/)) && method === "DELETE") {
      await withRuns(ctx, (runs) => {
        const i = runs.findIndex((r) => r.id === m![1]);
        if (i >= 0 && runs[i].status === "running") throw new ModuleError("That run is still working");
        if (i >= 0) runs.splice(i, 1);
      });
      await rm(join(await ctx.dataDir(), m[1]), { recursive: true, force: true });
      ctx.emit("removed", { id: m[1] });
      return { json: { ok: true } };
    }
    if ((m = path.match(/^\/file\/(run\w+)\/(c\w+)\/([\w.-]+\.(?:mp4|jpg))$/)) && method === "GET") {
      if (!req.query.has("download")) return { file: join(await ctx.dataDir(), m[1], m[2], m[3]) };
      // Save as "<clip title>-<n>.mp4" instead of clip.captioned.mp4.
      const run = (await listRuns(ctx)).find((r) => r.id === m![1]);
      const i = run?.clips.findIndex((c) => c.id === m![2]) ?? -1;
      const slug = (run?.clips[i]?.title ?? "clip").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "clip";
      return { file: join(await ctx.dataDir(), m[1], m[2], m[3]), download: `${slug}-${String(i + 1).padStart(2, "0")}${extname(m[3])}` };
    }
    return undefined;
  },

  tools: [
    {
      name: "make_clips",
      description:
        "Make short clips. mode 'link': clip one video (url). mode 'website': read a website (url), work out what it's about and clip matching moments from YouTube. mode 'topic': search YouTube for topic + objective and clip the best moments across the top results. Each clip is trimmed, reframed and edited in a look (punchy, clean, podcast, bold, story, news, plain); pacing (fast/natural/relaxed) and captions (any subtle style or none) can override the look. Takes minutes; returns the finished clips.",
      input: {
        mode: z.enum(["link", "topic", "website"]).describe("website: read the site at url, work out what it's about, search YouTube for it"),
        url: z.string().optional(),
        topic: z.string().optional(),
        objective: z.string().optional(),
        count: z.number().int().min(1).max(10).optional(),
        length: z.enum(["short", "medium", "long"]).optional(),
        look: z.string().optional(),
        pacing: z.enum(["fast", "natural", "relaxed"]).optional(),
        captions: z.string().optional().describe('subtle caption style, e.g. glide, or "none"'),
      },
      async run(ctx, a) {
        const { done } = await startRun(ctx, { count: 3, length: "medium", look: "punchy", ...a });
        const r = await done;
        if (r.status === "error") throw new Error(r.error);
        return r.clips.map((c, i) => `${i + 1}. ${c.title} (${c.duration?.toFixed(1) ?? "?"}s) [${c.status}]${c.reason ? ` – ${c.reason}` : ""}`).join("\n");
      },
    },
  ],
};
