// Shared by the server and the web app (no Node imports): is this input a video to clip,
// a website to research, or a topic to search?
/** Hosts whose links are videos to clip directly (link mode), not websites to research. */
const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtu\.be|tiktok\.com|vimeo\.com|twitch\.tv|dailymotion\.com|loom\.com|rumble\.com|streamable\.com)$/i;
const VIDEO_PATHS: [RegExp, RegExp][] = [
  [/(^|\.)instagram\.com$/i, /^\/(reel|reels|p|tv)\//i],
  [/(^|\.)(x|twitter)\.com$/i, /\/status\//i],
  [/(^|\.)facebook\.com$/i, /\/(watch|videos|reel)/i],
  [/(^|\.)reddit\.com$/i, /\/comments\//i],
  [/(^|\.)linkedin\.com$/i, /\/(posts|feed\/update)\//i],
];

export function isVideoLink(raw: string): boolean {
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (VIDEO_HOSTS.test(u.hostname)) return true;
    if (/\.(mp4|mov|webm|m4v|m3u8)$/i.test(u.pathname)) return true;
    return VIDEO_PATHS.some(([h, p]) => h.test(u.hostname) && p.test(u.pathname));
  } catch {
    return false;
  }
}

/** Looks like a URL or a bare domain ("stripe.com", "notion.so/product"). */
export function isUrlish(raw: string): boolean {
  const s = raw.trim();
  return /^https?:\/\/\S+$/i.test(s) || /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(s);
}

export type InputKind = "video" | "website" | "topic" | "empty";
export function inputKind(raw: string): InputKind {
  if (!raw.trim()) return "empty";
  if (!isUrlish(raw)) return "topic";
  return isVideoLink(raw) ? "video" : "website";
}
