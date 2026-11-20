// Captions module: subtle's 35 animated caption styles as a finishing pass on the edit.
// Flow: render the timeline with Studiox's own captions off → write subtle's words.json from the
// *timeline* transcript (cut words already gone, no second transcription) → run subtle.py --words.
// Engine: engines/subtle. Its renderer uses Remotion (Remotion License: free up to 3 people, see THIRD_PARTY.md).
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { platform } from "node:os";
import { z } from "zod";
import { ENGINES_DIR, lastJson, runEngine } from "../../core/engines.js";
import { probe, run } from "../../core/ffmpeg.js";
import { ProjectStore } from "../../core/project.js";
import { transcribe } from "../../core/transcribe.js";
import { jobs } from "../../core/jobs.js";
import { render, defaultExportName } from "../../core/render.js";
import { timelineDuration, timelineWords } from "../../core/shared/timeline.js";
import { ModuleError, type ModuleContext, type StudioModule } from "../types.js";

export interface CaptionStyleInfo {
  name: string;
  label: string;
  description: string;
  group: "speech" | "music";
  variants: string[];
  /** Puts a giant word behind the speaker (needs macOS for the cut-out). */
  behind: boolean;
  still: string | null;
}

export interface CaptionRenderOptions {
  style: string;
  emphasis?: "auto" | "numbers" | "off";
  emphasisWords?: string;
  placement?: "auto" | "off";
  behind?: "auto" | "on" | "off";
  numbers?: "auto" | "western" | "indian" | "off";
}

export interface CaptionRender {
  id: string;
  at: string;
  style: string;
  video: string;
  preview: string | null;
  highlighted: unknown;
  warnings: string[];
  seconds: number;
}

const STYLES_DIR = join(ENGINES_DIR, "subtle", "styles");
const STILLS_DIR = join(ENGINES_DIR, "subtle", "docs", "stills");

let styleCache: CaptionStyleInfo[] | null = null;
export async function listStyles(): Promise<CaptionStyleInfo[]> {
  if (styleCache) return styleCache;
  const files = (await readdir(STYLES_DIR)).filter((f) => f.endsWith(".json")).sort();
  styleCache = await Promise.all(
    files.map(async (f) => {
      const s = JSON.parse(await readFile(join(STYLES_DIR, f), "utf8"));
      const name = f.slice(0, -5);
      return {
        name,
        label: s.label ?? name,
        description: s.description ?? "",
        group: s.group === "music" ? "music" : "speech",
        variants: Object.keys(s.variants ?? {}),
        behind: !!s.behind?.enabled,
        still: existsSync(join(STILLS_DIR, `${name}.jpg`)) ? `/api/m/captions/still/${name}.jpg` : null,
      } satisfies CaptionStyleInfo;
    }),
  );
  return styleCache;
}

async function history(ctx: ModuleContext): Promise<CaptionRender[]> {
  const file = join(await ctx.dataDir(), "renders.json");
  return existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : [];
}

export async function renderCaptions(ctx: ModuleContext, opts: CaptionRenderOptions, progress?: (p: number, m?: string) => void): Promise<CaptionRender> {
  const styles = await listStyles();
  const [styleName] = opts.style.split(":");
  if (!styles.some((s) => s.name === styleName)) throw new ModuleError(`unknown style "${opts.style}". Styles: ${styles.map((s) => s.name).join(", ")}`);
  const project = await ctx.store.load();
  if (!timelineDuration(project)) throw new ModuleError("The timeline is empty: import a recording first");
  const { transcripts } = await ctx.store.context();
  const words = timelineWords(project, transcripts).filter((w) => w.word.text.trim());
  if (!words.length) throw new ModuleError("No transcript yet: wait for analysis to finish, then try again");

  const result = await jobs.run("captions", `Captions · ${opts.style}`, async (update) => {
    const step = (p: number, m?: string) => (update(p, m), progress?.(p, m));
    const dir = await ctx.dataDir();
    const id = `c${Date.now().toString(36)}`;
    const base = join(dir, `${id}.base.mp4`);
    step(0.02, "rendering the edit without captions");
    await render(ctx.store, {
      out: base,
      quality: "high",
      transform: (p) => ({ ...p, captions: { ...p.captions, enabled: false } }),
      onProgress: (f) => step(0.02 + f * 0.38, "rendering the edit without captions"),
    });

    const s = project.settings;
    const wordsFile = join(dir, `${id}.words.json`);
    await writeFile(
      wordsFile,
      JSON.stringify({
        version: 1,
        source: { sha256: id, durationMs: Math.round(timelineDuration(project) * 1000), fps: s.fps, width: s.width, height: s.height },
        language: Object.values(transcripts).find(Boolean)?.language ?? "en",
        model: "studiox-timeline",
        words: words.map((w) => ({ text: w.word.text.trim(), startMs: Math.round(w.start * 1000), endMs: Math.round(w.end * 1000), prob: w.word.conf ?? 1 })),
      }),
    );

    await mkdir(ctx.store.exportDir, { recursive: true });
    const out = join(ctx.store.exportDir, `${defaultExportName(project).replace(/\.mp4$/, "")}.${styleName}.mp4`);
    const args = [base, "--words", wordsFile, "--style", opts.style, "--out", out, "--work", join(dir, "work", id)];
    if (opts.emphasis) args.push("--emphasis", opts.emphasis);
    if (opts.emphasisWords?.trim()) args.push("--emphasis-words", opts.emphasisWords.trim());
    if (opts.placement) args.push("--placement", opts.placement);
    if (opts.behind) args.push("--behind", opts.behind);
    if (opts.numbers) args.push("--numbers", opts.numbers);

    // subtle reports steps only at the end; ease the bar while it works (first run also installs Remotion).
    let p = 0.42;
    const tick = setInterval(() => {
      p += (0.96 - p) * 0.03;
      step(p, "styling captions");
    }, 1000);
    let r: any;
    try {
      r = lastJson(await runEngine("subtle", "subtle.py", args, { cwd: dir }));
    } finally {
      clearInterval(tick);
    }
    let preview: string | null = null;
    if (r.preview && existsSync(r.preview)) {
      preview = `${id}.preview.jpg`;
      await copyFile(r.preview, join(dir, preview));
    }
    return {
      id,
      at: new Date().toISOString(),
      style: opts.style,
      video: basename(r.video ?? out),
      preview,
      highlighted: r.highlighted ?? null,
      warnings: r.warnings ?? [],
      seconds: r.totalSeconds ?? 0,
    } satisfies CaptionRender;
  });

  const all = [result, ...(await history(ctx))].slice(0, 30);
  await writeFile(join(await ctx.dataDir(), "renders.json"), JSON.stringify(all, null, 1));
  ctx.emit("render", result);
  return result;
}


// ---------------------------------------------------------------- any video file

export interface CaptionFileOptions {
  input: string;
  output: string;
  style: string;
  /** Timeline words in seconds; when given, subtle skips its own transcription. */
  words?: { text: string; start: number; end: number }[];
  work: string;
  emphasis?: "auto" | "numbers" | "off";
  emphasisWords?: string;
  placement?: "auto" | "off";
  behind?: "auto" | "on" | "off";
  onTick?: (p: number) => void;
}

/** Run subtle on one video file. */
export async function captionFile(o: CaptionFileOptions): Promise<{ output: string; preview: string | null; highlighted: unknown; warnings: string[] }> {
  await mkdir(o.work, { recursive: true });
  await mkdir(dirname(o.output), { recursive: true });
  const args = [o.input, "--style", o.style, "--out", o.output, "--work", o.work];
  if (o.words?.length) {
    const info = await probe(o.input);
    const wordsFile = join(o.work, "studiox-words.json"); // not words.json: subtle copies --words to <work>/words.json
    await writeFile(
      wordsFile,
      JSON.stringify({
        version: 1,
        source: { sha256: basename(o.input), durationMs: Math.round(info.duration * 1000), fps: info.fps || 30, width: info.width, height: info.height },
        language: "en",
        model: "studiox",
        words: o.words.map((w) => ({ text: w.text, startMs: Math.round(w.start * 1000), endMs: Math.round(w.end * 1000), prob: 1 })),
      }),
    );
    args.push("--words", wordsFile);
  }
  if (o.emphasis) args.push("--emphasis", o.emphasis);
  if (o.emphasisWords?.trim()) args.push("--emphasis-words", o.emphasisWords.trim());
  if (o.placement) args.push("--placement", o.placement);
  if (o.behind) args.push("--behind", o.behind);
  let p = 0.05;
  const tick = o.onTick ? setInterval(() => o.onTick!((p += (0.95 - p) * 0.03)), 1000) : null;
  try {
    const r = lastJson(await runEngine("subtle", "subtle.py", args, { cwd: o.work }));
    return { output: r.video ?? o.output, preview: r.preview && existsSync(r.preview) ? r.preview : null, highlighted: r.highlighted ?? null, warnings: r.warnings ?? [] };
  } finally {
    if (tick) clearInterval(tick);
  }
}

// ---------------------------------------------------------------- one pass

/** Styles that need extra layers (a person matte, a blurred backdrop, per-shot subject data) can't be a single overlay. */
export async function needsTwoPass(styleName: string): Promise<boolean> {
  const [name] = styleName.split(":");
  const st = JSON.parse(await readFile(join(STYLES_DIR, `${name}.json`), "utf8"));
  return !!(st.behind?.enabled || st.subject || st.backdropBlur || st.recipe?.plate?.backdropBlur || Object.values(st.variants ?? {}).some((v: any) => v?.backdropBlur));
}

/**
 * Captions for a single-encode render. subtle analyses a quick draft of the edit (cuts, grouping, placement,
 * legibility, palette) and stops; then its renderer draws only the transparent caption layer at full size.
 * The caller burns that layer in during its one final render (RenderOptions.overlay).
 */
export async function captionOverlay(o: {
  draft: string;
  width: number;
  height: number;
  style: string;
  words: { text: string; start: number; end: number }[];
  work: string;
  emphasis?: "auto" | "numbers" | "off";
  emphasisWords?: string;
  placement?: "auto" | "off";
}): Promise<{ overlay: string; captions: string; highlighted: unknown }> {
  await mkdir(o.work, { recursive: true });
  const info = await probe(o.draft);
  const wordsFile = join(o.work, "studiox-words.json");
  await writeFile(
    wordsFile,
    JSON.stringify({
      version: 1,
      source: { sha256: basename(o.draft), durationMs: Math.round(info.duration * 1000), fps: info.fps || 30, width: info.width, height: info.height },
      language: "en",
      model: "studiox",
      words: o.words.map((w) => ({ text: w.text, startMs: Math.round(w.start * 1000), endMs: Math.round(w.end * 1000), prob: 1 })),
    }),
  );
  const args = [o.draft, "--words", wordsFile, "--style", o.style, "--work", o.work, "--stop-after", "group"];
  if (o.emphasis) args.push("--emphasis", o.emphasis);
  if (o.emphasisWords?.trim()) args.push("--emphasis-words", o.emphasisWords.trim());
  if (o.placement) args.push("--placement", o.placement);
  const r = lastJson(await runEngine("subtle", "subtle.py", args, { cwd: o.work }));

  // The draft is small; sizes in captions are % of the frame, so only the canvas size changes.
  const capFile = join(o.work, "captions.json");
  const cap = JSON.parse(await readFile(capFile, "utf8"));
  cap.video = { ...cap.video, width: o.width, height: o.height };
  await writeFile(capFile, JSON.stringify(cap));

  const [name] = o.style.split(":");
  const stylePath = existsSync(join(o.work, "style.json")) ? join(o.work, "style.json") : join(STYLES_DIR, `${name}.json`);
  const overlay = join(o.work, "overlay.mov");
  const template = join(ENGINES_DIR, "subtle", "template");
  if (!existsSync(join(template, "node_modules"))) await run("npm", ["ci", "--no-audit", "--no-fund"], { cwd: template });
  await run("node", [join(ENGINES_DIR, "subtle", "template", "render.mjs"), "--captions", capFile, "--style", stylePath, "--layer", "all", "--out", overlay], {
    cwd: join(ENGINES_DIR, "subtle", "template"),
  });
  return { overlay, captions: capFile, highlighted: r.highlighted ?? null };
}

export interface CaptionJob {
  id: string;
  at: string;
  name: string;
  style: string;
  status: "running" | "done" | "error";
  progress: number;
  error?: string;
  video?: string;
  preview?: string | null;
}

async function captionJobs(ctx: ModuleContext): Promise<CaptionJob[]> {
  const file = join(await ctx.dataDir(), "jobs.json");
  return existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : [];
}
let jobLock: Promise<unknown> = Promise.resolve();
async function saveJob(ctx: ModuleContext, job: CaptionJob) {
  const next = jobLock.then(async () => {
    const all = (await captionJobs(ctx)).filter((j) => j.id !== job.id);
    await writeFile(join(await ctx.dataDir(), "jobs.json"), JSON.stringify([job, ...all].slice(0, 60), null, 1));
  });
  jobLock = next.catch(() => {});
  await next;
  ctx.emit("job", job);
}

/** Caption an uploaded file or a finished clip. Returns at once; progress streams over the socket. */
export async function startCaptionJob(ctx: ModuleContext, body: { input: string; name?: string; style: string } & Omit<CaptionRenderOptions, "style">): Promise<CaptionJob> {
  const styles = await listStyles();
  if (!styles.some((s) => s.name === body.style.split(":")[0])) throw new ModuleError(`unknown style "${body.style}"`);
  const dir = await ctx.dataDir();
  const clipsDir = resolve(ctx.store.dataDir, "modules", "clips");
  const input = body.input.startsWith("clip:") ? resolve(clipsDir, body.input.slice(5)) : resolve(dir, body.input);
  const allowed = [resolve(dir), clipsDir];
  if (!allowed.some((r) => input.startsWith(r + sep)) || !existsSync(input)) throw new ModuleError("That video isn't available any more");
  const id = `k${Date.now().toString(36)}`;
  const job: CaptionJob = { id, at: new Date().toISOString(), name: body.name ?? basename(input), style: body.style, status: "running", progress: 0.02 };
  await saveJob(ctx, job);
  void jobs
    .run("captions", `Captions · ${body.style}`, async (update) => {
      // Words for subtle, so it never runs its own (1.6 GB) speech model:
      //  - a Studiox clip: re-render its project without the built-in captions/hook, use its exact timeline words;
      //  - any other video: transcribe locally with the editor's Whisper.
      let source = input;
      let words: { text: string; start: number; end: number }[] = [];
      const clipDir = dirname(input);
      if (body.input.startsWith("clip:") && existsSync(join(clipDir, "cutroom.json"))) {
        update(0.03, "preparing the clip");
        const store = await ProjectStore.open(clipDir);
        source = join(dir, "work", id, "base.mp4");
        await mkdir(dirname(source), { recursive: true });
        await render(store, { out: source, quality: "high", transform: (p) => ({ ...p, captions: { ...p.captions, enabled: false }, hook: { ...p.hook, enabled: false } }) });
        const { transcripts } = await store.context();
        words = timelineWords(await store.load(), transcripts).map((w) => ({ text: w.word.text.trim(), start: w.start, end: w.end }));
        store.close();
      } else {
        update(0.03, "transcribing");
        const t = await transcribe("in", input, join(dir, "work", id));
        words = t.words.map((w) => ({ text: w.text.trim(), start: w.start, end: w.end }));
      }
      words = words.filter((w) => w.text);
      const r = await captionFile({
        input: source,
        words,
        output: join(dir, "out", `${id}.mp4`),
        style: body.style,
        work: join(dir, "work", id),
        emphasis: body.emphasis,
        emphasisWords: body.emphasisWords,
        placement: body.placement,
        behind: body.behind,
        onTick: (p) => {
          update(p, "styling captions");
          job.progress = p;
          ctx.emit("job", job);
        },
      });
      let preview: string | null = null;
      if (r.preview) {
        preview = `${id}.jpg`;
        await copyFile(r.preview, join(dir, "out", preview));
      }
      Object.assign(job, { status: "done", progress: 1, video: `${id}.mp4`, preview });
      await saveJob(ctx, job);
    })
    .catch(async (err) => {
      Object.assign(job, { status: "error", error: (err instanceof Error ? err.message : String(err)).split("\n").filter(Boolean).slice(-2).join(" ") });
      await saveJob(ctx, job);
    });
  return job;
}

export const captionsModule: StudioModule = {
  id: "captions",
  title: "Captions",
  summary: "35 animated caption styles with smart highlights, burned in as a finishing pass.",

  async route(ctx, req) {
    const { method, path } = req;
    if (path === "/styles" && method === "GET") return { json: { styles: await listStyles(), behindSupported: platform() === "darwin" } };
    if (path === "/renders" && method === "GET") return { json: await history(ctx) };
    if (path === "/render" && method === "POST") return { json: await renderCaptions(ctx, await req.body<CaptionRenderOptions>()) };
    if (path === "/jobs" && method === "GET") return { json: await captionJobs(ctx) };
    if (path === "/jobs" && method === "POST") return { json: await startCaptionJob(ctx, await req.body()) };
    if (path === "/upload" && method === "POST") {
      const name = (req.query.get("name") ?? "video.mp4").replace(/[^\w.-]+/g, "_").slice(-80);
      if (!/\.(mp4|mov|m4v|webm|mkv)$/i.test(name)) throw new ModuleError("Upload an MP4, MOV, M4V, WebM or MKV video");
      const rel = `uploads/${Date.now().toString(36)}-${name}`;
      await req.saveTo(join(await ctx.dataDir(), rel));
      return { json: { input: rel, name } };
    }
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/still\/(\w+)\.jpg$/)) && method === "GET") return { file: join(STILLS_DIR, `${m[1]}.jpg`) };
    if ((m = path.match(/^\/preview\/(c\w+\.preview\.jpg)$/)) && method === "GET") return { file: join(await ctx.dataDir(), m[1]) };
    if ((m = path.match(/^\/out\/(k\w+\.(?:mp4|jpg))$/)) && method === "GET") return { file: join(await ctx.dataDir(), "out", m[1]), download: req.query.has("download") };
    return undefined;
  },

  tools: [
    {
      name: "list_caption_styles",
      description: "List the Pro caption styles (subtle engine): name, look, and whether it puts a giant word behind the speaker.",
      input: {},
      readOnly: true,
      async run() {
        const styles = await listStyles();
        return styles.map((s) => `${s.name}${s.variants.length ? ` (variants: ${s.variants.join(", ")})` : ""}${s.behind ? " [behind speaker]" : ""}${s.group === "music" ? " [music]" : ""}: ${s.description}`).join("\n");
      },
    },
    {
      name: "render_pro_captions",
      description:
        "Export the current edit with Pro animated captions (subtle engine) as a finishing pass. Uses the timeline transcript, highlights numbers/names/key words automatically. Writes <name>.<style>.mp4 to the exports folder. Several minutes; the first run installs the renderer.",
      input: {
        style: z.string().describe("style name, or style:variant (see list_caption_styles)"),
        emphasis: z.enum(["auto", "numbers", "off"]).optional(),
        emphasisWords: z.string().optional().describe("comma-separated words to always highlight"),
        placement: z.enum(["auto", "off"]).optional(),
        behind: z.enum(["auto", "on", "off"]).optional(),
      },
      async run(ctx, args, progress) {
        const r = await renderCaptions(ctx, args, progress);
        return `Rendered ${r.video} with style ${r.style} in ${Math.round(r.seconds)}s.${r.warnings.length ? `\nWarnings: ${r.warnings.join("; ")}` : ""}`;
      },
    },
  ],

  async doctor() {
    return [
      { name: "macOS (behind-the-speaker styles, smart placement)", ok: platform() === "darwin", detail: platform() === "darwin" ? undefined : "front captions only" },
    ];
  },
};
