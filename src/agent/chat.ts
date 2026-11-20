// In-app chat agent. Claude drives the studio through the same tools an external agent gets over MCP:
// we build the MCP server in-process (embedded) and connect to it with an in-memory transport.
//
// Loop: manual streaming loop on the beta Messages API (server-side refusal fallback is beta).
// Every event is broadcast to the editor ({ type: "chat", ... }) and the conversation is saved under
// <project>/.cutroom/chat/ so a reload picks up where it left off.
import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ProjectStore } from "../core/project.js";
import { uid } from "../core/shared/timeline.js";
import { buildMcpServer } from "../mcp/server.js";

const MODEL = process.env.STUDIOX_MODEL ?? "claude-opus-5-5";

const SYSTEM = `You are Studiox, a video editor that works by conversation. The user is looking at the Studiox app: a chat beside a live preview of their edit. You change the edit only through your tools; every change lands in the editor live and can be undone.

How to work:
- Look before you cut: read the timeline and transcript first (get_timeline, get_transcript); use view_frames when the picture matters.
- Batch related operations into one edit call. After a meaningful change, say in one or two plain sentences what changed and what you'd suggest next.
- For "make it like this video": add_reference, read it with get_reference, edit toward it, then check_against_reference.
- For finished captions in a designed look: list_caption_styles, then render_pro_captions. For quick burned-in captions: edit with set_captions.
- Long jobs (exports, references, pro captions) take minutes; tell the user what is running.
- Be brief. No headings. Use short lists only when listing options. Times as m:ss.
- If a request is ambiguous and a wrong guess would cost real work (deleting a lot, exporting), ask one short question first. Otherwise act.`;

export type ChatPart =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool"; id: string; name: string; input: unknown; status: "running" | "done" | "error"; result?: string; images?: string[]; progress?: number; detail?: string };

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  parts: ChatPart[];
  at: string;
}

export interface ChatContext {
  workspace?: string;
  playhead?: number;
  selection?: string;
}

interface Saved {
  version: 1;
  api: Anthropic.Beta.BetaMessageParam[];
  log: ChatMessage[];
}

/** Credentials the SDK can find: env vars or an `ant auth login` profile. */
export function hasCredentials(): boolean {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || existsSync(join(homedir(), ".config", "anthropic")));
}

export class ChatAgent {
  private client: Anthropic | null = null;
  private mcp: Client | null = null;
  private tools: Anthropic.Beta.BetaTool[] = [];
  private state: Saved | null = null;
  private abort: AbortController | null = null;

  constructor(
    private store: ProjectStore,
    private emit: (msg: unknown) => void,
  ) {}

  get busy() {
    return !!this.abort;
  }

  private get dir() {
    return join(this.store.dataDir, "chat");
  }

  private async load(): Promise<Saved> {
    if (this.state) return this.state;
    const file = join(this.dir, "thread.json");
    this.state = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : { version: 1, api: [], log: [] };
    return this.state!;
  }

  private async save() {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, "thread.json"), JSON.stringify(this.state));
  }

  async history(): Promise<{ log: ChatMessage[]; busy: boolean; available: boolean; model: string }> {
    return { log: (await this.load()).log, busy: this.busy, available: hasCredentials(), model: MODEL };
  }

  async reset(): Promise<void> {
    this.stop();
    this.state = { version: 1, api: [], log: [] };
    await rm(this.dir, { recursive: true, force: true });
    this.emit({ type: "chat", event: "reset" });
  }

  stop() {
    this.abort?.abort();
  }

  private async connect() {
    if (this.mcp) return;
    const { server } = await buildMcpServer({ store: this.store, embedded: true });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "studiox-chat", version: "1" });
    await client.connect(b);
    const { tools } = await client.listTools();
    this.tools = tools.map((t) => ({ name: t.name, description: t.description ?? "", input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema }));
    this.mcp = client;
  }

  /** Run one user turn to completion. Resolves when Claude is done (or stopped). */
  async send(text: string, ctx: ChatContext = {}): Promise<void> {
    if (this.busy) throw new Error("Claude is still working on the last message. Stop it first or wait.");
    if (!text.trim()) throw new Error("Message is empty");
    const state = await this.load();
    this.abort = new AbortController();
    const signal = this.abort.signal;

    const startLen = state.api.length;
    const user: ChatMessage = { id: uid("m"), role: "user", parts: [{ type: "text", text: text.trim() }], at: new Date().toISOString() };
    state.log.push(user);
    this.emit({ type: "chat", event: "message", message: user });

    const reply: ChatMessage = { id: uid("m"), role: "assistant", parts: [], at: new Date().toISOString() };
    state.log.push(reply);
    this.emit({ type: "chat", event: "message", message: reply });
    this.emit({ type: "chat", event: "busy", busy: true });

    // Volatile context goes after the user's words, so the cached prefix (tools, system, history) stays stable.
    const context = [ctx.workspace && `workspace: ${ctx.workspace}`, ctx.playhead !== undefined && `playhead: ${ctx.playhead.toFixed(2)}s`, ctx.selection && `selection: ${ctx.selection}`]
      .filter(Boolean)
      .join("; ");
    state.api.push({ role: "user", content: [{ type: "text", text: text.trim() }, ...(context ? [{ type: "text" as const, text: `<studio_context>${context}</studio_context>` }] : [])] });

    const part = <T extends ChatPart>(p: T): T => {
      reply.parts.push(p);
      this.emit({ type: "chat", event: "part", id: reply.id, index: reply.parts.length - 1, part: p });
      return p;
    };
    const patch = (p: ChatPart, change: Partial<ChatPart>) => {
      Object.assign(p, change);
      this.emit({ type: "chat", event: "part", id: reply.id, index: reply.parts.indexOf(p), part: p });
    };

    try {
      if (!hasCredentials()) throw new Error("NO_CREDENTIALS");
      this.client ??= new Anthropic();
      await this.connect();

      for (let turn = 0; turn < 40; turn++) {
        const stream = this.client.beta.messages.stream(
          {
            model: MODEL,
            max_tokens: 64000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            thinking: { type: "adaptive", display: "summarized" },
            output_config: { effort: "medium" },
            cache_control: { type: "ephemeral" },
            system: SYSTEM,
            tools: this.tools,
            messages: state.api,
          },
          { signal },
        );

        let textPart: Extract<ChatPart, { type: "text" }> | null = null;
        let thinkPart: Extract<ChatPart, { type: "thinking" }> | null = null;
        stream.on("streamEvent", (ev) => {
          if (ev.type === "content_block_start") {
            textPart = null;
            thinkPart = null;
            if (ev.content_block.type === "text") textPart = part({ type: "text", text: "" });
            if (ev.content_block.type === "thinking") thinkPart = part({ type: "thinking", text: "" });
          } else if (ev.type === "content_block_delta") {
            if (ev.delta.type === "text_delta" && textPart) {
              textPart.text += ev.delta.text;
              this.emit({ type: "chat", event: "delta", id: reply.id, index: reply.parts.indexOf(textPart), text: ev.delta.text });
            } else if (ev.delta.type === "thinking_delta" && thinkPart) {
              thinkPart.text += ev.delta.thinking;
              this.emit({ type: "chat", event: "delta", id: reply.id, index: reply.parts.indexOf(thinkPart), text: ev.delta.thinking });
            }
          }
        });

        const message = await stream.finalMessage();
        // Drop empty thinking/text shells from the display log.
        const before = reply.parts.length;
        reply.parts = reply.parts.filter((p) => !((p.type === "thinking" || p.type === "text") && !p.text.trim()));
        if (reply.parts.length !== before) this.emit({ type: "chat", event: "replace", message: reply });
        state.api.push({ role: "assistant", content: message.content });

        if (message.stop_reason === "refusal") {
          part({ type: "text", text: "I can't help with that request." });
          break;
        }
        if (message.stop_reason === "pause_turn") continue;
        const uses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
        if (!uses.length) break;
        if (message.stop_reason === "max_tokens") {
          part({ type: "text", text: "That response ran too long and was cut off before the tool call finished. Try a smaller request." });
          // Close every pending tool call so the history stays valid.
          state.api.push({ role: "user", content: uses.map((u) => ({ type: "tool_result" as const, tool_use_id: u.id, is_error: true, content: "not run: response cut off" })) });
          break;
        }

        // Run this turn's tools in parallel and return every result in one user message.
        const results = await Promise.all(uses.map((u) => this.runTool(u, part, patch, signal)));
        state.api.push({ role: "user", content: results });
        await this.save();
        if (signal.aborted) break;
      }
    } catch (err) {
      if (signal.aborted) {
        part({ type: "text", text: "_Stopped._" });
        this.repairHistory(state);
      } else {
        // Nothing answered this user turn: drop it so it isn't replayed. Otherwise close any open tool calls.
        if (state.api.length === startLen + 1) state.api.pop();
        else this.repairHistory(state);
        part({ type: "text", text: describeError(err) });
      }
    } finally {
      this.abort = null;
      await this.save();
      this.emit({ type: "chat", event: "done", id: reply.id, message: reply });
      this.emit({ type: "chat", event: "busy", busy: false });
    }
  }

  private async runTool(
    use: Anthropic.Beta.BetaToolUseBlock,
    part: <T extends ChatPart>(p: T) => T,
    patch: (p: ChatPart, c: Partial<ChatPart>) => void,
    signal: AbortSignal,
  ): Promise<Anthropic.Beta.BetaToolResultBlockParam> {
    const p = part({ type: "tool", id: use.id, name: use.name, input: use.input, status: "running" });
    try {
      const res = await this.mcp!.callTool({ name: use.name, arguments: use.input as Record<string, unknown> }, undefined, {
        signal,
        timeout: 30 * 60_000,
        resetTimeoutOnProgress: true,
        onprogress: (pr) => patch(p, { progress: pr.total ? pr.progress / pr.total : undefined, detail: pr.message }),
      });
      const content = (res.content ?? []) as ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
      const images: string[] = [];
      const blocks: Anthropic.Beta.BetaToolResultBlockParam["content"] = [];
      for (const c of content) {
        if (c.type === "text") blocks.push({ type: "text", text: c.text });
        else if (c.type === "image") {
          blocks.push({ type: "image", source: { type: "base64", media_type: c.mimeType as "image/jpeg", data: c.data } });
          const name = `${use.id}-${images.length}.${c.mimeType.includes("png") ? "png" : "jpg"}`;
          await mkdir(this.dir, { recursive: true });
          await writeFile(join(this.dir, name), Buffer.from(c.data, "base64"));
          images.push(name);
        }
      }
      const summary = content.find((c) => c.type === "text")?.text ?? "";
      patch(p, { status: res.isError ? "error" : "done", result: summary.slice(0, 4000), images, progress: undefined, detail: undefined });
      return { type: "tool_result", tool_use_id: use.id, is_error: !!res.isError, content: blocks.length ? blocks : "(no output)" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      patch(p, { status: "error", result: msg });
      return { type: "tool_result", tool_use_id: use.id, is_error: true, content: msg };
    }
  }

  /** After a stop mid-turn, make sure every tool_use has a tool_result so the next request is valid. */
  private repairHistory(state: Saved) {
    const last = state.api[state.api.length - 1];
    if (last?.role !== "assistant" || typeof last.content === "string") return;
    const ids = last.content.filter((b) => b.type === "tool_use").map((b) => (b as Anthropic.Beta.BetaToolUseBlock).id);
    if (ids.length) state.api.push({ role: "user", content: ids.map((id) => ({ type: "tool_result" as const, tool_use_id: id, is_error: true, content: "stopped by the user" })) });
  }
}

function describeError(err: unknown): string {
  if (err instanceof Error && err.message === "NO_CREDENTIALS")
    return "I need Claude API access to work here. Set `ANTHROPIC_API_KEY` (or run `ant auth login`) and restart Studiox. You can also connect Claude Code over MCP and leave notes instead.";
  if (err instanceof Anthropic.AuthenticationError) return "The Claude API rejected the credentials. Check `ANTHROPIC_API_KEY` and restart Studiox.";
  if (err instanceof Anthropic.RateLimitError) return "The Claude API is rate-limiting right now. Wait a moment and send again.";
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the Claude API. Check your connection and send again.";
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status}: ${err.message}`;
  return `Something went wrong: ${err instanceof Error ? err.message : String(err)}`;
}
