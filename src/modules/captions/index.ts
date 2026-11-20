// Captions module: subtle's 35 animated caption styles as a finishing pass on the edit.
// Flow: render the timeline with Studiox's own captions off → write subtle's words.json from the
// *timeline* transcript (cut words already gone, no second transcription) → run subtle.py --words.
// Engine: engines/subtle. Its renderer uses Remotion (Remotion License: free up to 3 people, see THIRD_PARTY.md).
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { platform } from "node:os";
import { z } from "zod";
import { ENGINES_DIR, lastJson, runEngine } from "../../core/engines.js";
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

export const captionsModule: StudioModule = {
  id: "captions",
  title: "Captions",
  summary: "35 animated caption styles with smart highlights, burned in as a finishing pass.",

  async route(ctx, req) {
    const { method, path } = req;
    if (path === "/styles" && method === "GET") return { json: { styles: await listStyles(), behindSupported: platform() === "darwin" } };
    if (path === "/renders" && method === "GET") return { json: await history(ctx) };
    if (path === "/render" && method === "POST") return { json: await renderCaptions(ctx, await req.body<CaptionRenderOptions>()) };
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/still\/(\w+)\.jpg$/)) && method === "GET") return { file: join(STILLS_DIR, `${m[1]}.jpg`) };
    if ((m = path.match(/^\/preview\/(c\w+\.preview\.jpg)$/)) && method === "GET") return { file: join(await ctx.dataDir(), m[1]) };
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
