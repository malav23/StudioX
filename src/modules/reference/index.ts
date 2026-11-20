// Reference module: dissect a reference video (link or file), show it beside your edit, score your
// edit against it, and turn the fixes into timeline notes the agent can work through.
// Engine: engines/dissect (dissect.py, dissect.py check), run through `uv run`.
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { jobs } from "../../core/jobs.js";
import { lastJson, runEngine } from "../../core/engines.js";
import { render } from "../../core/render.js";
import { timelineDuration, uid } from "../../core/shared/timeline.js";
import { ModuleError, type ModuleContext, type StudioModule } from "../types.js";

export type Depth = "quick" | "standard" | "deep";

export interface CheckItem {
  name: string;
  weight: number;
  status: "pass" | "warn" | "fail" | "skip";
  score: number | null;
  summary: string;
}

export interface CheckResult {
  at: string;
  score: number;
  verdict: string;
  checks: CheckItem[];
  fixes: string[];
  notes: string[];
  fps: number;
}

export interface Reference {
  id: string;
  source: string;
  depth: Depth;
  status: "running" | "ready" | "error";
  createdAt: string;
  error?: string;
  /** Dissection folder, relative to the module data dir. */
  folder?: string;
  title?: string;
  platform?: string;
  duration?: number;
  shots?: number;
  words?: number;
  /** Frame sheets in reading order, relative to the dissection folder. */
  sheets?: string[];
  stats?: { cutsPerMin: number; wpm?: number; lufs?: number; aspect?: string; fps?: number; };
  lastCheck?: CheckResult;
}

const locks = new WeakMap<object, Promise<unknown>>();
async function withIndex<T>(ctx: ModuleContext, fn: (refs: Reference[]) => Promise<T> | T): Promise<T> {
  const prev = locks.get(ctx.store) ?? Promise.resolve();
  const next = prev.then(async () => {
    const file = join(await ctx.dataDir(), "index.json");
    const refs: Reference[] = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : [];
    const out = await fn(refs);
    await writeFile(file, JSON.stringify(refs, null, 1));
    return out;
  });
  locks.set(ctx.store, next.catch(() => {}));
  return next;
}

export async function listReferences(ctx: ModuleContext): Promise<Reference[]> {
  return withIndex(ctx, (refs) => refs.slice());
}

async function patch(ctx: ModuleContext, id: string, p: Partial<Reference>): Promise<Reference> {
  const ref = await withIndex(ctx, (refs) => {
    const r = refs.find((x) => x.id === id);
    if (!r) throw new ModuleError(`no reference ${id}`, 404);
    Object.assign(r, p);
    return { ...r };
  });
  ctx.emit("reference", ref);
  return ref;
}

async function getRef(ctx: ModuleContext, id: string): Promise<Reference> {
  const r = (await listReferences(ctx)).find((x) => x.id === id);
  if (!r) throw new ModuleError(`no reference ${id}`, 404);
  return r;
}

/** Start a dissection. Returns at once; the work runs as a job and the entry updates over the socket. */
export async function addReference(ctx: ModuleContext, source: string, depth: Depth = "standard"): Promise<{ ref: Reference; done: Promise<Reference> }> {
  source = source.trim();
  if (!source) throw new ModuleError("Paste a video link or a file path");
  const isUrl = /^https?:\/\//i.test(source);
  if (!isUrl) {
    source = resolve(source.replace(/^~(?=$|\/)/, process.env.HOME ?? "~"));
    if (!existsSync(source)) throw new ModuleError(`not a link or an existing file: ${source}`);
  }
  const ref: Reference = { id: uid("r"), source, depth, status: "running", createdAt: new Date().toISOString() };
  await withIndex(ctx, (refs) => void refs.unshift(ref));
  ctx.emit("reference", ref);
  const done = jobs
    .run("reference", `Dissect ${isUrl ? new URL(source).hostname.replace(/^www\./, "") : "file"}`, async (update) => {
      const dir = await ctx.dataDir();
      let p = 0.02;
      const out = await runEngine("dissect", "dissect.py", [source, "--depth", depth, "--out", dir], {
        uv: true,
        onLine: (line) => {
          const m = /^\[dissect\]\s*(.+)/.exec(line);
          if (!m) return;
          p = p + (0.95 - p) * 0.12; // the engine reports steps, not fractions: ease toward done
          update(p, m[1].slice(0, 120));
        },
      });
      const r = lastJson(out);
      if (!r.ok) throw new Error(`${r.error ?? "dissect failed"}${r.fix ? `\n${r.fix}` : ""}`);
      return r;
    })
    .then(async (r: any) => {
      const folder = relative(await ctx.dataDir(), r.folder);
      const stats = await readStats(r.folder, r);
      return patch(ctx, ref.id, {
        status: "ready",
        folder,
        title: r.title,
        platform: r.platform,
        duration: r.duration_s,
        shots: r.shots,
        words: r.words,
        sheets: (r.sheets_in_reading_order ?? []).map((s: string) => relative(r.folder, s)),
        stats,
      });
    })
    .catch((err) => patch(ctx, ref.id, { status: "error", error: err instanceof Error ? err.message : String(err) }));
  return { ref, done };
}

async function readStats(folder: string, r: any): Promise<Reference["stats"]> {
  const stats: NonNullable<Reference["stats"]> = { cutsPerMin: r.duration_s ? Math.round((r.shots / r.duration_s) * 600) / 10 : 0 };
  try {
    const A = JSON.parse(await readFile(join(folder, "data", "analysis.json"), "utf8"));
    if (A.speech?.wpm) stats.wpm = Math.round(A.speech.wpm);
    if (typeof A.loudness?.integrated_lufs === "number") stats.lufs = A.loudness.integrated_lufs;
    if (A.video?.aspect) stats.aspect = A.video.aspect;
    if (A.video?.fps) stats.fps = A.video.fps;
  } catch {
    /* analysis.json is optional */
  }
  return stats;
}

/** Render the current edit and score it against a reference. */
export async function checkReference(ctx: ModuleContext, id: string, progress?: (p: number, m?: string) => void): Promise<CheckResult> {
  const ref = await getRef(ctx, id);
  if (ref.status !== "ready" || !ref.folder) throw new ModuleError("That reference isn't ready yet");
  const project = await ctx.store.load();
  if (!timelineDuration(project)) throw new ModuleError("The timeline is empty: import a recording first");
  const result = await jobs.run("check", `Score vs “${(ref.title ?? "reference").slice(0, 40)}”`, async (update) => {
    const step = (p: number, m?: string) => (update(p, m), progress?.(p, m));
    const dir = await ctx.dataDir();
    const out = join(dir, `check-${Date.now()}.mp4`);
    step(0.02, "rendering your edit");
    await render(ctx.store, { out, quality: "standard", onProgress: (f) => step(0.02 + f * 0.6, "rendering your edit") });
    step(0.65, "measuring");
    try {
      const raw = await runEngine("dissect", "dissect.py", ["check", out, "--ref", join(dir, ref.folder!), "--json"], { uv: true });
      const r = lastJson(raw);
      return {
        at: new Date().toISOString(),
        score: r.score,
        verdict: r.verdict,
        checks: (r.checks ?? []).map((c: any) => ({ name: c.name, weight: c.weight, status: c.status, score: c.score, summary: c.summary })),
        fixes: (r.fixes ?? []).map((f: any) => (typeof f === "string" ? f : (f[2] ?? String(f)))),
        notes: r.notes ?? [],
        fps: r.render?.fps ?? project.settings.fps,
      } satisfies CheckResult;
    } finally {
      await rm(out, { force: true });
    }
  });
  await patch(ctx, id, { lastCheck: result });
  return result;
}

/** Turn the last check's fixes into feedback notes on the timeline, so the agent loop picks them up. */
export async function fixesToNotes(ctx: ModuleContext, id: string, max = 8): Promise<number> {
  const ref = await getRef(ctx, id);
  const check = ref.lastCheck;
  if (!check) throw new ModuleError("Run a check first");
  const dur = timelineDuration(await ctx.store.load());
  let n = 0;
  for (const fix of check.fixes.slice(0, max)) {
    const f = /\bf(\d+)\b/.exec(fix);
    const start = f ? Math.min(dur, Number(f[1]) / (check.fps || 30)) : 0;
    await ctx.store.addFeedback({ note: `Reference check (${check.score}/100): ${fix}`, time: { start, end: null } });
    n++;
  }
  return n;
}

export async function removeReference(ctx: ModuleContext, id: string): Promise<void> {
  const dir = await ctx.dataDir();
  const removed = await withIndex(ctx, (refs) => {
    const i = refs.findIndex((r) => r.id === id);
    return i >= 0 ? refs.splice(i, 1)[0] : undefined;
  });
  if (removed?.folder) await rm(join(dir, removed.folder), { recursive: true, force: true });
  ctx.emit("removed", { id });
}

function formatRef(r: Reference): string {
  if (r.status !== "ready") return `${r.id} [${r.status}] ${r.source}${r.error ? `\n  error: ${r.error}` : ""}`;
  const s = r.stats;
  return [
    `${r.id} “${r.title}” (${r.platform}, ${r.duration?.toFixed(1)}s, ${r.shots} shots${s ? `, ${s.cutsPerMin} cuts/min` : ""}${s?.wpm ? `, ${s.wpm} wpm` : ""}${s?.aspect ? `, ${s.aspect}` : ""})`,
    r.lastCheck ? `  last check: ${r.lastCheck.score}/100, ${r.lastCheck.verdict}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export const referenceModule: StudioModule = {
  id: "reference",
  title: "Reference",
  summary: "Dissect a video you want to match, then score your edit against it.",

  async route(ctx, req) {
    const { method, path } = req;
    if (path === "/list" && method === "GET") return { json: await listReferences(ctx) };
    if (path === "/analyze" && method === "POST") {
      const { source, depth } = await req.body<{ source: string; depth?: Depth }>();
      const { ref } = await addReference(ctx, source, depth);
      return { json: ref };
    }
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/(\w+)\/check$/)) && method === "POST") return { json: await checkReference(ctx, m[1]) };
    if ((m = path.match(/^\/(\w+)\/notes$/)) && method === "POST") return { json: { added: await fixesToNotes(ctx, m[1]) } };
    if ((m = path.match(/^\/(\w+)$/)) && method === "DELETE") {
      await removeReference(ctx, m[1]);
      return { json: { ok: true } };
    }
    if ((m = path.match(/^\/(\w+)\/(facts|measured)$/)) && method === "GET") {
      const ref = await getRef(ctx, m[1]);
      if (!ref.folder) throw new ModuleError("not ready");
      const file = join(await ctx.dataDir(), ref.folder, `${m[2]}.md`);
      return { json: { markdown: existsSync(file) ? await readFile(file, "utf8") : "" } };
    }
    if ((m = path.match(/^\/(\w+)\/file\/(.+)$/)) && method === "GET") {
      const ref = await getRef(ctx, m[1]);
      if (!ref.folder) throw new ModuleError("not ready");
      const base = join(await ctx.dataDir(), ref.folder);
      const rel = decodeURIComponent(m[2]);
      const file = resolve(base, rel);
      if (isAbsolute(rel) || !file.startsWith(base + sep) || !/\.(jpe?g|png|webp|md|json)$/i.test(file)) throw new ModuleError("forbidden", 403);
      return { file };
    }
    return undefined;
  },

  tools: [
    {
      name: "add_reference",
      description:
        "Dissect a reference video (YouTube/TikTok/Reels/X link or a local file) the user wants their edit to match. Measures every cut, pace, type, palette, loudness and speech timing. Takes ~3 min for a 40 s video; returns when done.",
      input: { source: z.string().describe("video link or local file path"), depth: z.enum(["quick", "standard", "deep"]).optional() },
      async run(ctx, args, progress) {
        const { done } = await addReference(ctx, args.source, args.depth);
        const timer = setInterval(() => {
          const j = jobs.list().find((x) => x.kind === "reference" && x.status === "running");
          if (j) progress(j.progress, j.detail);
        }, 1000);
        try {
          const r = await done;
          if (r.status === "error") throw new Error(r.error);
          return `Reference ready:\n${formatRef(r)}\nRead its measurements with get_reference.`;
        } finally {
          clearInterval(timer);
        }
      },
    },
    {
      name: "get_reference",
      description: "List dissected references, or read one's measured facts (shots in frames, pace, type, palette, sound) to plan an edit that matches it.",
      input: { id: z.string().optional().describe("reference id; omit to list all") },
      readOnly: true,
      async run(ctx, args) {
        const refs = await listReferences(ctx);
        if (!args.id) return refs.length ? refs.map(formatRef).join("\n") : "No references yet. Use add_reference with a link.";
        const r = refs.find((x) => x.id === args.id);
        if (!r) throw new Error(`no reference ${args.id}`);
        if (r.status !== "ready" || !r.folder) return formatRef(r);
        const dir = join(await ctx.dataDir(), r.folder);
        const measured = existsSync(join(dir, "measured.md")) ? await readFile(join(dir, "measured.md"), "utf8") : await readFile(join(dir, "facts.md"), "utf8");
        return `${formatRef(r)}\n\n${measured.slice(0, 24_000)}`;
      },
    },
    {
      name: "check_against_reference",
      description:
        "Render the current edit and score it 0-100 against a reference (cuts, pace, brightness, motion, loudness, format), with concrete fixes in frames. Set as_notes to pin the fixes on the timeline as feedback notes, then work through them with get_feedback.",
      input: { id: z.string(), as_notes: z.boolean().optional() },
      async run(ctx, args, progress) {
        const c = await checkReference(ctx, args.id, progress);
        const added = args.as_notes ? await fixesToNotes(ctx, args.id) : 0;
        return [
          `Score ${c.score}/100. ${c.verdict}`,
          ...c.checks.map((x) => `- ${x.name}: ${x.status}${x.score !== null ? ` (${x.score.toFixed(2)})` : ""}: ${x.summary}`),
          "",
          c.fixes.length ? "Fixes, most important first:" : "No fixes needed.",
          ...c.fixes.slice(0, 12).map((f, i) => `${i + 1}. ${f}`),
          added ? `\nPinned ${added} fixes as feedback notes.` : "",
        ].join("\n");
      },
    },
  ],

  async doctor() {
    const { run } = await import("../../core/ffmpeg.js");
    try {
      await run("uv", ["--version"]);
      return [{ name: "uv (runs dissect)", ok: true }];
    } catch {
      return [{ name: "uv (runs dissect)", ok: false, fix: "curl -LsSf https://astral.sh/uv/install.sh | sh" }];
    }
  },
};
