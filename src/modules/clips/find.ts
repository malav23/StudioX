// Finding the moments worth clipping. Three finders, same contract:
//   api    – your clipping API (STUDIOX_CLIP_API), when set
//   claude – Claude reads the transcript, when Claude API credentials exist
//   local  – a transparent scorer that always works offline
import Anthropic from "@anthropic-ai/sdk";
import { hasCredentials } from "../../agent/chat.js";
import type { SourceVideo, TWord } from "./youtube.js";

export interface FindRequest {
  sources: { video: SourceVideo; words: TWord[] }[];
  count: number;
  minLen: number;
  maxLen: number;
  topic?: string;
  objective?: string;
}

export interface Moment {
  sourceId: string;
  start: number;
  end: number;
  title: string;
  hook: string | null;
  reason: string;
  score: number;
}

export type FinderId = "api" | "claude" | "local";

export function activeFinder(): FinderId {
  if (process.env.STUDIOX_CLIP_API) return "api";
  if (hasCredentials()) return "claude";
  return "local";
}

export async function findMoments(req: FindRequest): Promise<{ finder: FinderId; moments: Moment[] }> {
  const finder = activeFinder();
  try {
    if (finder === "api") return { finder, moments: snap(req, await viaApi(req)) };
    if (finder === "claude") return { finder, moments: snap(req, await viaClaude(req)) };
  } catch (err) {
    console.error(`[clips] ${finder} finder failed, using local:`, err);
  }
  return { finder: "local", moments: viaLocal(req) };
}

// ---------------------------------------------------------------- phrases

interface Phrase {
  start: number;
  end: number;
  text: string;
  /** Pause after this phrase, seconds. */
  gap: number;
}

/** Split words into phrases at pauses and sentence ends (auto captions rarely have punctuation, so pauses matter most). */
export function phrases(words: TWord[]): Phrase[] {
  const out: Phrase[] = [];
  let cur: TWord[] = [];
  const flush = (gap: number) => {
    if (cur.length) out.push({ start: cur[0].start, end: cur[cur.length - 1].end, text: cur.map((w) => w.text).join(" "), gap });
    cur = [];
  };
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    const gap = next ? next.start - w.end : 2;
    if (gap > 0.45 || /[.?!]["')]?$/.test(w.text) || cur.length >= 16) flush(gap);
  });
  flush(2);
  return out;
}

// ---------------------------------------------------------------- local scorer

const STOP = new Set("a an the and or but if of to in on at for with by from is are was were be been it this that these those i you he she we they my your our their me us them what which who how why when where do does did so just not no yes can will would should could about into than then there here as up out over also very really get got like".split(" "));
const HOOKS = /\b(how|why|what|secret|mistake|never|stop|biggest|truth|nobody|everyone|wrong|best|worst|most|only|first|actually|here's|thing|problem|wish|learned|lesson|rule|trick|real reason)\b/i;

function terms(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => w.replace(/(ing|ed|es|s)$/, ""));
}

function viaLocal(req: FindRequest): Moment[] {
  const query = new Set(terms(`${req.topic ?? ""} ${req.objective ?? ""}`));
  const cands: Moment[] = [];
  for (const { video, words } of req.sources) {
    const ps = phrases(words);
    for (let i = 0; i < ps.length; i++) {
      // A phrase after a real pause (or a sentence end) is a clean entry point. Auto captions rarely
      // have pauses, so this is a bonus, not a requirement.
      const cleanStart = i === 0 || ps[i - 1].gap >= 0.35 || /[.?!]["')]?$/.test(ps[i - 1].text) ? 1 : 0;
      let j = i;
      while (j + 1 < ps.length && ps[j + 1].end - ps[i].start <= req.maxLen) j++;
      // Walk back to the last phrase that ends on a pause, keeping the minimum length.
      while (j > i && ps[j].gap < 0.4 && ps[j - 1].end - ps[i].start >= req.minLen) j--;
      const start = ps[i].start;
      const end = ps[j].end;
      const len = end - start;
      if (len < req.minLen || len > req.maxLen + 0.5) continue;
      // Skip the video's own intro (greetings, "so today…") unless the whole video is short.
      if (start < 12 && video.duration > 120) continue;
      const text = ps.slice(i, j + 1).map((p) => p.text).join(" ");
      const t = terms(text);
      const hits = query.size ? t.filter((w) => query.has(w)).length : 0;
      const relevance = query.size ? Math.min(1, hits / (3 + len / 15)) : 0.5;
      const opening = ps[i].text.split(" ").slice(0, 12).join(" ");
      const greeting = /^(hi|hey|hello|dude|welcome|so today|in this video|what's up|okay so|alright)\b/i.test(opening) ? 1 : 0;
      const hook = (HOOKS.test(opening) ? 0.6 : 0) + (/\?/.test(opening) || /^(how|why|what)\b/i.test(opening) ? 0.2 : 0) + (/\d/.test(opening) ? 0.2 : 0);
      const wps = t.length ? text.split(" ").length / len : 0;
      const pace = wps >= 2 && wps <= 4 ? 1 : 0.5;
      const ending = ps[j].gap >= 0.6 ? 1 : 0.6;
      const score = 0.42 * relevance + 0.28 * Math.min(1, hook) + 0.12 * pace + 0.09 * ending + 0.09 * cleanStart - 0.25 * greeting;
      const why = [
        hits ? `${hits} mention${hits === 1 ? "" : "s"} of your topic` : null,
        hook >= 0.6 ? "opens with a hook" : null,
        ending === 1 ? "ends on a clean pause" : null,
      ].filter(Boolean);
      // Title: the first phrase with real substance (a short "Not really." opener says nothing).
      const titleSrc = ps.slice(i, j + 1).map((p) => p.text).find((t) => t.split(" ").length >= 5) ?? opening;
      cands.push({ sourceId: video.id, start, end, title: titleFrom(titleSrc.split(" ").slice(0, 12).join(" ")), hook: null, reason: why.join(", ") || "self-contained stretch", score });
    }
  }
  return pickNonOverlapping(cands, req.count);
}

function titleFrom(s: string) {
  const t = s.replace(/\s+/g, " ").trim();
  return (t.length > 60 ? t.slice(0, 57).replace(/\s+\S*$/, "") + "…" : t).replace(/^./, (c) => c.toUpperCase());
}

function pickNonOverlapping(cands: Moment[], n: number): Moment[] {
  const picked: Moment[] = [];
  for (const c of cands.sort((a, b) => b.score - a.score)) {
    if (picked.length >= n) break;
    if (picked.some((p) => p.sourceId === c.sourceId && c.start < p.end + 5 && c.end > p.start - 5)) continue;
    picked.push(c);
  }
  return picked;
}

// ---------------------------------------------------------------- shared: transcript as numbered lines

function transcriptText(req: FindRequest): string {
  return req.sources
    .map(({ video, words }) => {
      const lines = phrases(words).map((p) => `[${p.start.toFixed(1)}-${p.end.toFixed(1)}] ${p.text}`);
      return `### source ${video.id}: "${video.title}" (${Math.round(video.duration)}s)\n${lines.join("\n")}`;
    })
    .join("\n\n");
}

/** Keep model/API answers inside real phrase boundaries, the requested length, and the source. */
function snap(req: FindRequest, ms: Moment[]): Moment[] {
  const out: Moment[] = [];
  for (const m of ms) {
    const src = req.sources.find((s) => s.video.id === m.sourceId);
    if (!src) continue;
    const ps = phrases(src.words);
    const a = ps.reduce((best, p) => (Math.abs(p.start - m.start) < Math.abs(best.start - m.start) ? p : best), ps[0]);
    const b = ps.reduce((best, p) => (Math.abs(p.end - m.end) < Math.abs(best.end - m.end) ? p : best), ps[0]);
    if (!a || !b || b.end <= a.start) continue;
    out.push({ ...m, start: a.start, end: Math.min(b.end, a.start + req.maxLen + 3) });
  }
  return pickNonOverlapping(out, req.count);
}

// ---------------------------------------------------------------- claude

async function viaClaude(req: FindRequest): Promise<Moment[]> {
  const client = new Anthropic();
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["clips"],
    properties: {
      clips: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["sourceId", "start", "end", "title", "hook", "reason", "score"],
          properties: {
            sourceId: { type: "string" },
            start: { type: "number" },
            end: { type: "number" },
            title: { type: "string" },
            hook: { type: "string" },
            reason: { type: "string" },
            score: { type: "number" },
          },
        },
      },
    },
  } as const;
  const res = await client.messages.create({
    model: process.env.STUDIOX_MODEL ?? "claude-opus-5-5",
    max_tokens: 16000,
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    system:
      "You pick the moments from long videos that make the best short clips: each one must stand on its own (a listener with no context gets it), open strong in the first 3 seconds, and land a complete thought. Prefer moments that serve the user's topic and objective. Times must come from the transcript's [start-end] marks.",
    messages: [
      {
        role: "user",
        content: `Find the ${req.count} best clips, each ${req.minLen}-${req.maxLen} seconds.${req.topic ? `\nTopic: ${req.topic}` : ""}${req.objective ? `\nObjective: ${req.objective}` : ""}

For each: sourceId, start and end in seconds, a title (under 60 characters), a hook (3-7 words, shown on screen over the first seconds), the reason in one short sentence, and a score 0-1.

${transcriptText(req)}`,
      },
    ],
  });
  if (res.stop_reason === "refusal") throw new Error("Claude declined");
  const text = res.content.find((b) => b.type === "text");
  return text && text.type === "text" ? JSON.parse(text.text).clips : [];
}

// ---------------------------------------------------------------- your API

async function viaApi(req: FindRequest): Promise<Moment[]> {
  const res = await fetch(process.env.STUDIOX_CLIP_API!, {
    method: "POST",
    headers: { "content-type": "application/json", ...(process.env.STUDIOX_CLIP_API_KEY ? { authorization: `Bearer ${process.env.STUDIOX_CLIP_API_KEY}` } : {}) },
    body: JSON.stringify({
      count: req.count,
      minLen: req.minLen,
      maxLen: req.maxLen,
      topic: req.topic,
      objective: req.objective,
      sources: req.sources.map(({ video, words }) => ({ id: video.id, title: video.title, url: video.url, duration: video.duration, words })),
    }),
  });
  if (!res.ok) throw new Error(`clip API ${res.status}`);
  const data = (await res.json()) as { clips: Moment[] };
  return data.clips;
}
