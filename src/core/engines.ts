// Runs the vendored Python engines (engines/subtle, engines/dissect) as subprocesses.
// Engines are never imported or edited: we talk to them through their CLIs and file contracts.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./ffmpeg.js";

/** <repo>/engines, both from src/core (tsx) and dist/core (built). */
export const ENGINES_DIR = process.env.STUDIOX_ENGINES ?? resolve(fileURLToPath(import.meta.url), "..", "..", "..", "engines");

export type EngineId = "subtle" | "dissect";

export function engineScript(engine: EngineId, script: string): string {
  const file = engine === "dissect" ? join(ENGINES_DIR, "dissect", "scripts", script) : join(ENGINES_DIR, "subtle", "scripts", script);
  if (!existsSync(file)) throw new Error(`Engine script missing: ${file}. Is engines/${engine} vendored?`);
  return file;
}

export interface EngineRunOptions {
  /** Run through `uv run` so PEP 723 inline dependencies install themselves (dissect). Default: plain python3. */
  uv?: boolean;
  cwd?: string;
  signal?: AbortSignal;
  /** Each stderr line, for progress. */
  onLine?: (line: string) => void;
  env?: Record<string, string>;
}

export async function runEngine(engine: EngineId, script: string, args: string[], opts: EngineRunOptions = {}): Promise<string> {
  const file = engineScript(engine, script);
  const [cmd, argv]: [string, string[]] = opts.uv ? ["uv", ["run", "--quiet", file, ...args]] : ["python3", ["-E", "-s", file, ...args]];
  try {
    const { stdout } = await run(cmd, argv, { cwd: opts.cwd, signal: opts.signal, onStderrLine: opts.onLine, env: opts.env });
    return stdout.toString();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/uv not found/.test(msg)) throw new Error("uv is required for this feature. Install it: curl -LsSf https://astral.sh/uv/install.sh | sh");
    throw err;
  }
}

/** Engines print one JSON document on stdout (sometimes after other lines). Take the last parseable object. */
export function lastJson<T = any>(stdout: string): T {
  const trimmed = stdout.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall back to the last top-level {...} block.
    const start = trimmed.lastIndexOf("\n{");
    if (start >= 0) return JSON.parse(trimmed.slice(start + 1));
    throw new Error(`Engine did not return JSON:\n${trimmed.slice(-800)}`);
  }
}
