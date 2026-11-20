// Website → what it's about → YouTube searches. Used by the "website" clipping mode.
import Anthropic from "@anthropic-ai/sdk";
import { hasCredentials } from "../../agent/chat.js";
export { isVideoLink, isUrlish } from "./links.js";

export interface SiteInfo {
  url: string;
  title: string;
  siteName: string;
  description: string;
  image: string | null;
  headings: string[];
  /** Readable body text, trimmed. */
  text: string;
}

export interface SiteBrief {
  topic: string;
  objective: string;
  queries: string[];
  /** Who wrote the brief: claude, or the page's own title/description. */
  by: "claude" | "page";
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", hellip: "…" };
const decode = (s: string) =>
  s
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e.toLowerCase()] ?? m),
    )
    .replace(/\s+/g, " ")
    .trim();
const strip = (html: string) => decode(html.replace(/<[^>]+>/g, " "));

function meta(html: string, ...names: string[]): string {
  for (const n of names) {
    const re = new RegExp(`<meta[^>]+(?:name|property)=["']${n}["'][^>]*>`, "i");
    const tag = re.exec(html)?.[0];
    const content = tag && /content=["']([^"']*)["']/i.exec(tag)?.[1];
    if (content?.trim()) return decode(content);
  }
  return "";
}

/** Fetch a page and pull out what it's about. Plain HTML only: no scripts run. */
export async function readWebsite(raw: string, signal?: AbortSignal): Promise<SiteInfo> {
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const res = await fetch(url, {
    redirect: "follow",
    signal: signal ?? AbortSignal.timeout(20_000),
    headers: { "user-agent": "Mozilla/5.0 (compatible; Studiox/1.0; +https://github.com)", accept: "text/html,application/xhtml+xml" },
  });
  if (!res.ok) throw new Error(`The website answered ${res.status}. Check the address, or type the topic instead.`);
  if (!/html/i.test(res.headers.get("content-type") ?? "html")) throw new Error("That link isn't a web page. Paste a website, a video link, or type a topic.");
  const html = (await res.text()).slice(0, 2_000_000);
  const body = html
    .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ");
  const headings = [...body.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => strip(m[1])).filter((h) => h.length > 2 && h.length < 140);
  const paragraphs = [...body.matchAll(/<(p|li)[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => strip(m[2])).filter((t) => t.length > 40);
  const finalUrl = res.url || url;
  const image = meta(html, "og:image", "twitter:image");
  return {
    url: finalUrl,
    title: meta(html, "og:title", "twitter:title") || strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "") || new URL(finalUrl).hostname,
    siteName: meta(html, "og:site_name", "application-name") || new URL(finalUrl).hostname.replace(/^www\./, ""),
    description: meta(html, "description", "og:description", "twitter:description"),
    image: image ? new URL(image, finalUrl).toString() : null,
    headings: [...new Set(headings)].slice(0, 20),
    text: paragraphs.join("\n").slice(0, 6000),
  };
}

// ---------------------------------------------------------------- brief

/** Turn a site into a clipping brief: topic, objective, 2–3 YouTube searches. */
export async function briefFor(site: SiteInfo, goal?: string): Promise<SiteBrief> {
  if (hasCredentials()) {
    try {
      return await viaClaude(site, goal);
    } catch (err) {
      console.error("[clips] website brief via Claude failed, using the page:", err);
    }
  }
  return fromPage(site, goal);
}

async function viaClaude(site: SiteInfo, goal?: string): Promise<SiteBrief> {
  const client = new Anthropic();
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["topic", "objective", "queries"],
    properties: {
      topic: { type: "string" },
      objective: { type: "string" },
      queries: { type: "array", items: { type: "string" } },
    },
  } as const;
  const res = await client.messages.create({
    model: process.env.STUDIOX_MODEL ?? "claude-opus-5-5",
    max_tokens: 2000,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    system:
      "You plan short-form video clips for a website. Read what the site is about and who it's for, then say what clips from existing YouTube videos would serve it: the topic, the objective (what a viewer should get from the clips), and 2-3 YouTube search queries (3-7 words each, the way people search, no brand names unless the brand is famous) that will surface talking-head videos with those moments.",
    messages: [
      {
        role: "user",
        content: `Website: ${site.url}\nName: ${site.siteName}\nTitle: ${site.title}\nDescription: ${site.description}\nHeadings: ${site.headings.join(" | ")}\n\n${site.text.slice(0, 4000)}${goal ? `\n\nThe user's goal for the clips: ${goal}` : ""}`,
      },
    ],
  });
  if (res.stop_reason === "refusal") throw new Error("declined");
  const block = res.content.find((b) => b.type === "text");
  const out = JSON.parse(block && block.type === "text" ? block.text : "{}");
  const queries = (out.queries as string[]).map((q) => q.trim()).filter(Boolean).slice(0, 3);
  if (!queries.length) throw new Error("no queries");
  return { topic: out.topic, objective: goal || out.objective, queries, by: "claude" };
}

const STOP = new Set(
  ("a an the and or but of to in on at for with by from is are be your you our we it its this that these those home official site website welcome best top free online new get gets how what why all more page app " +
    "that's works work working help helps helping make makes every any across way ways one just like can will into than then also very really world leading platform solution solutions " +
    "everything anything everyone better faster easier simple simply powerful modern next")
    .split(" "),
);

/** Actions people search for ("how to accept payments"). Matched in the description and headings. */
const ACTIONS =
  "accept|build|automate|start|grow|scale|manage|learn|launch|sell|hire|invest|design|write|edit|find|track|plan|create|organize|organise|run|raise|market|save|cook|train|teach|fix|improve|negotiate|code|ship|price|hire|lead|write";

/** Without a model: the page's own words, shaped the way people search YouTube. */
export function fromPage(site: SiteInfo, goal?: string): SiteBrief {
  const brand = site.siteName.toLowerCase().replace(/\.(com|io|ai|co|org|net|app|dev)$/, "");
  const brandBits = new Set(brand.split(/[^a-z0-9]+/).filter(Boolean));
  const content = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s'-]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w) && !brandBits.has(w) && !/^\d+$/.test(w));

  // Topic: the title without the brand part.
  const parts = site.title.split(/\s+[|–—·:-]\s+/).map((p) => p.trim()).filter(Boolean);
  const nonBrand = parts.filter((p) => !content(p).every((w) => brand.includes(w)) && content(p).length);
  const topic = content(nonBrand.sort((a, b) => content(b).length - content(a).length)[0] ?? site.title).slice(0, 5).join(" ");

  const source = [site.description, ...site.headings].join(". ");
  const queries: string[] = [];
  // 1. Phrases the page already says as "how to …".
  for (const m of source.matchAll(/how to ([a-z][a-z' -]{3,60})/gi)) queries.push(`how to ${m[1].trim().split(/\s+/).slice(0, 5).join(" ").replace(/[.,;:]$/, "")}`);
  // 2. Action + object: "accept payments", "automate busywork".
  for (const m of source.matchAll(new RegExp(`\\b(${ACTIONS})\\s+((?:[a-z'-]+\\s+){0,2}[a-z'-]+)`, "gi"))) {
    const obj = content(m[2]).slice(0, 3).join(" ");
    if (obj) queries.push(`how to ${m[1].toLowerCase()} ${obj}`);
  }
  // 3. The topic itself, as an explainer.
  if (topic) queries.push(`${topic} explained`);
  if (goal) queries.unshift(content(goal).slice(0, 6).join(" "));

  // Dedupe on content words, so "start a company" and "start company" count once.
  const seenKeys = new Set<string>();
  const unique = queries
    .map((q) => q.replace(/\s+/g, " ").trim())
    .filter((q) => {
      const key = content(q).join(" ");
      if (q.split(" ").length < 2 || seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    })
    .slice(0, 3);
  return {
    topic: topic || site.siteName,
    objective: goal || site.description || `Explain what ${site.siteName} is about`,
    queries: unique.length ? unique : [site.siteName],
    by: "page",
  };
}
