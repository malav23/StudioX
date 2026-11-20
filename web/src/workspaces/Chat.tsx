import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { timelineDuration } from "../../../src/core/shared/timeline";
import { api, chat } from "../api";
import { Icon } from "../components/Icon";
import { Player } from "../components/Player";
import { setWorkspace } from "../components/Rail";
import { store, toast, useStore, type ChatMessage, type ChatPart } from "../store";

/** Send a message from anywhere (⌘K "Ask Claude"): switch to Chat and go. */
export async function askClaude(text: string) {
  setWorkspace("chat");
  store.set({ paletteOpen: false });
  await sendMessage(text);
}

async function sendMessage(text: string) {
  const s = store.get();
  try {
    await chat.send(text, {
      workspace: s.workspace,
      playhead: s.time,
      selection: s.range ? `${s.range.start.toFixed(2)}–${s.range.end.toFixed(2)}s` : undefined,
    });
  } catch (e) {
    toast((e as Error).message, "error");
  }
}

// What each tool is called in the thread: [while running, when done].
const TOOL_LABEL: Record<string, [string, string]> = {
  get_timeline: ["Reading the timeline", "Read the timeline"],
  get_transcript: ["Reading the transcript", "Read the transcript"],
  view_frames: ["Looking at frames", "Looked at frames"],
  preview: ["Rendering a preview", "Rendered a preview"],
  get_selection: ["Checking your selection", "Checked your selection"],
  list_styles: ["Checking looks and styles", "Checked looks and styles"],
  find_retakes: ["Finding retakes", "Found retakes"],
  apply_brand: ["Applying your brand", "Applied your brand"],
  get_feedback: ["Reading your notes", "Read your notes"],
  update_feedback: ["Updating a note", "Updated a note"],
  edit: ["Editing", "Edited the timeline"],
  undo: ["Undoing", "Undid the last edit"],
  redo: ["Redoing", "Redid the edit"],
  export: ["Exporting", "Exported"],
  import_media: ["Importing media", "Imported media"],
  analyze: ["Analyzing media", "Analyzed media"],
  add_reference: ["Dissecting the reference", "Dissected the reference"],
  get_reference: ["Reading the reference", "Read the reference"],
  check_against_reference: ["Scoring against the reference", "Scored against the reference"],
  list_caption_styles: ["Browsing caption styles", "Browsed caption styles"],
  render_pro_captions: ["Rendering captions", "Rendered captions"],
};
const TOOL_ICON: Record<string, string> = {
  edit: "scissors",
  view_frames: "grid",
  preview: "film",
  export: "share",
  render_pro_captions: "captions",
  list_caption_styles: "captions",
  add_reference: "target",
  get_reference: "target",
  check_against_reference: "target",
  undo: "undo",
  redo: "redo",
  get_transcript: "layers",
};

function opsSummary(input: unknown): string {
  const ops = (input as { ops?: { op: string }[] })?.ops;
  if (!Array.isArray(ops)) return "";
  const names = [...new Set(ops.map((o) => o.op.replace(/_/g, " ")))];
  return `${ops.length} change${ops.length === 1 ? "" : "s"}: ${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : ""}`;
}

export function ChatWorkspace() {
  const c = useStore((s) => s.chat);
  const project = useStore((s) => s.project);
  const hasMedia = !!project?.clips.length;
  const threadRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (!c.loaded) chat.load().catch((e) => toast(e.message, "error"));
  }, [c.loaded]);

  // Follow the stream unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = threadRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [c.log]);

  const empty = c.loaded && !c.log.length;
  const meta = project ? `${project.name} · ${fmt(timelineDuration(project))} · ${project.settings.width}×${project.settings.height}` : "";

  return (
    <div className={`chatws ${empty ? "is-empty" : ""}`}>
      <section className="chat-col" aria-label="Conversation">
        <header className="chat-head">
          <div className="chat-title">
            <span className="chat-dot" data-busy={c.busy || undefined} data-off={!c.available || undefined} title={c.available ? "Connected" : "Not connected: no Claude API credentials"} />
            <span>Claude</span>
            {c.model && <span className="chat-model">{c.model}</span>}
          </div>
          {!!c.log.length && (
            <button className="ghost sm" onClick={() => chat.reset().catch((e) => toast(e.message, "error"))} disabled={c.busy} title="Start a new conversation">
              <Icon name="plus" size={13} />
              New chat
            </button>
          )}
        </header>

        {empty ? (
          <div className="chat-hero">
            <p className="eyebrow">{meta}</p>
            <h1 className="hero-title">{hasMedia ? "What should we make of this?" : "Drop a recording to begin."}</h1>
            <p className="hero-sub">
              {hasMedia
                ? "Tell Claude what you want in plain words. It reads the transcript, watches the frames, edits the timeline and shows you every change on the right."
                : "Drag a video anywhere onto this window. Claude transcribes it, then you can just say what you want."}
            </p>
            {!c.available && <SetupNote />}
            <Composer big />
            {hasMedia && <Suggestions />}
          </div>
        ) : (
          <>
            <div
              className="thread"
              ref={threadRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}
            >
              {c.log.map((m, i) => (
                <Message key={m.id} m={m} live={c.busy && i === c.log.length - 1} />
              ))}
            </div>
            <div className="chat-foot">
              {!c.available && <SetupNote />}
              <Composer />
            </div>
          </>
        )}
      </section>

      <aside className="chat-stage" aria-label="Live preview">
        <div className="stage-frame">
          <Player />
        </div>
        <StageStrip />
      </aside>
    </div>
  );
}

function SetupNote() {
  return (
    <div className="setup-note" role="note">
      <b>Connect Claude to chat here.</b> Set <code>ANTHROPIC_API_KEY</code> (or run <code>ant auth login</code>) and restart Studiox. Claude Code can also drive this
      studio over MCP: <code>claude mcp add studiox -- node dist/cli.js mcp</code>.
    </div>
  );
}

const SUGGESTIONS: { label: string; prompt: string; fill?: boolean }[] = [
  { label: "Tighten it", prompt: "Cut the filler words, false starts and long pauses. Keep it natural." },
  { label: "Make a vertical short", prompt: "Turn this into a 9:16 short: reframe on the speaker, punch in on the key line, and add captions." },
  { label: "Find the best 30 seconds", prompt: "Find the strongest 30-second moment that works on its own and trim the timeline to it." },
  { label: "Match a video I like", prompt: "Match the editing style of this video: ", fill: true },
  { label: "Add a hook title", prompt: "Write a short hook title for the opening seconds and add it." },
];

function Suggestions() {
  return (
    <div className="suggest">
      {SUGGESTIONS.map((s) => (
        <button
          key={s.label}
          className="suggest-chip"
          onClick={() => {
            if (s.fill) {
              window.dispatchEvent(new CustomEvent("studiox:compose", { detail: s.prompt }));
            } else void sendMessage(s.prompt);
          }}
        >
          {s.label}
          <Icon name={s.fill ? "plus" : "nextTri"} size={11} />
        </button>
      ))}
    </div>
  );
}

function Composer({ big = false }: { big?: boolean }) {
  const busy = useStore((s) => s.chat.busy);
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const fill = (e: Event) => {
      setText((e as CustomEvent<string>).detail);
      requestAnimationFrame(() => {
        const el = ref.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    };
    window.addEventListener("studiox:compose", fill);
    return () => window.removeEventListener("studiox:compose", fill);
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const submit = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText("");
    void sendMessage(t);
  };

  return (
    <form
      className={`composer-box ${big ? "big" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <textarea
        ref={ref}
        rows={1}
        value={text}
        autoFocus={big}
        aria-label="Message Claude"
        placeholder={busy ? "Claude is working… you can type your next message" : "Ask for an edit, paste a link to a video you like…"}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className="composer-row">
        <button type="button" className="ghost icon" title="Add a video or image" onClick={() => fileRef.current?.click()}>
          <Icon name="plus" size={16} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="video/*,audio/*,image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const empty = !store.get().project?.clips.length;
            toast(`Uploading ${f.name}…`);
            try {
              await api.upload(f, empty ? "main" : "library");
              toast(`Imported ${f.name}; transcribing in the background`);
            } catch (err) {
              toast((err as Error).message, "error");
            }
          }}
        />
        <span className="composer-hint">
          <kbd>↵</kbd> send · <kbd>⇧↵</kbd> new line
        </span>
        {busy ? (
          <button type="button" className="send stop" onClick={() => chat.stop()} title="Stop Claude">
            <span className="stop-sq" />
          </button>
        ) : (
          <button type="submit" className="send" disabled={!text.trim()} title="Send">
            <Icon name="arrowUp" size={16} />
          </button>
        )}
      </div>
    </form>
  );
}

function Message({ m, live }: { m: ChatMessage; live: boolean }) {
  if (m.role === "user")
    return (
      <div className="msg user">
        <div className="bubble">{(m.parts[0] as { text: string })?.text}</div>
      </div>
    );
  const lastText = m.parts.map((p) => p.type).lastIndexOf("text");
  return (
    <div className="msg assistant">
      <div className="avatar" aria-hidden>
        S
      </div>
      <div className="msg-body">
        {!m.parts.length && live && <Typing />}
        {m.parts.map((p, i) => (
          <Part key={i} p={p} streaming={live && i === m.parts.length - 1} caret={live && i === lastText} />
        ))}
        {live && !!m.parts.length && m.parts[m.parts.length - 1].type !== "text" && m.parts.every((p) => p.type !== "tool" || p.status !== "running") && <Typing />}
      </div>
    </div>
  );
}

function Typing() {
  return (
    <span className="typing" aria-label="Claude is thinking">
      <i />
      <i />
      <i />
    </span>
  );
}

function Part({ p, streaming, caret }: { p: ChatPart; streaming: boolean; caret: boolean }) {
  const [open, setOpen] = useState(false);
  if (p.type === "text")
    return (
      <div className={`md ${caret && streaming ? "caret" : ""}`}>
        <Markdown text={p.text} />
      </div>
    );
  if (p.type === "thinking")
    return (
      <details className="thought" open={streaming}>
        <summary>{streaming ? "Thinking…" : "Thought it through"}</summary>
        <p>{p.text}</p>
      </details>
    );
  const [running, done] = TOOL_LABEL[p.name] ?? [`Running ${p.name}`, p.name.replace(/_/g, " ")];
  const extra = p.name === "edit" ? opsSummary(p.input) : "";
  return (
    <div className={`tool ${p.status}`}>
      <button className="tool-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="tool-ico">{p.status === "running" ? <span className="spin" /> : <Icon name={p.status === "error" ? "close" : (TOOL_ICON[p.name] ?? "check")} size={13} />}</span>
        <span className="tool-label">
          {p.status === "running" ? `${running}…` : p.status === "error" ? `${done} (failed)` : done}
          {extra && <span className="tool-extra"> · {extra}</span>}
        </span>
        {p.status === "running" && p.detail && <span className="tool-detail">{p.detail}</span>}
        <span className="tool-caret" data-open={open || undefined}>
          <Icon name="nextTri" size={10} />
        </span>
      </button>
      {p.status === "running" && p.progress !== undefined && (
        <div className="bar">
          <div style={{ width: `${Math.round(p.progress * 100)}%` }} />
        </div>
      )}
      {!!p.images?.length && (
        <div className="tool-images">
          {p.images.map((im) => (
            <a key={im} href={`/api/chat/img/${im}`} target="_blank" rel="noreferrer">
              <img src={`/api/chat/img/${im}`} alt="Frames Claude looked at" loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {open && (
        <div className="tool-detail-box">
          <p className="eyebrow">Input</p>
          <pre>{JSON.stringify(p.input, null, 2)}</pre>
          {p.result && (
            <>
              <p className="eyebrow">Result</p>
              <pre>{p.result}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Below the preview: what the edit is now, and anything running. */
function StageStrip() {
  const project = useStore((s) => s.project);
  const jobs = useStore((s) => Object.values(s.jobs).filter((j) => j.status === "running"));
  const notes = useStore((s) => s.feedback.filter((f) => f.status !== "resolved").length);
  const review = useStore((s) => s.review?.changes.length ?? 0);
  if (!project) return null;
  const words = project.clips.length;
  return (
    <div className="stage-strip">
      <dl className="stage-facts">
        <div>
          <dt>Length</dt>
          <dd>{fmt(timelineDuration(project))}</dd>
        </div>
        <div>
          <dt>Frame</dt>
          <dd>
            {project.settings.width}×{project.settings.height}
          </dd>
        </div>
        <div>
          <dt>Clips</dt>
          <dd>{words}</dd>
        </div>
        <div>
          <dt>Captions</dt>
          <dd>{project.captions.enabled ? (project.captions.preset ?? "on") : "off"}</dd>
        </div>
      </dl>
      {jobs.map((j) => (
        <div key={j.id} className="stage-job">
          <span className="spin" />
          <span>{j.label}</span>
          <span className="bar">
            <span style={{ width: `${Math.round(j.progress * 100)}%` }} />
          </span>
        </div>
      ))}
      <div className="stage-actions">
        {review > 0 && (
          <button className="sm" onClick={() => setWorkspace("edit")}>
            Review {review} change{review === 1 ? "" : "s"}
          </button>
        )}
        {notes > 0 && (
          <button
            className="sm"
            onClick={() => {
              setWorkspace("edit");
              store.set({ rightTab: "feedback", rightOpen: true, inspectorOpen: true });
            }}
          >
            {notes} open note{notes === 1 ? "" : "s"}
          </button>
        )}
        <button className="sm" onClick={() => setWorkspace("edit")}>
          <Icon name="edit" size={13} />
          Open editor
        </button>
      </div>
    </div>
  );
}

function fmt(t: number) {
  const m = Math.floor(t / 60);
  const s = Math.round(t % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ---------------------------------------------------------------- tiny, safe markdown
// Paragraphs, bullet and numbered lists, **bold**, *italic* / _italic_, `code`. No HTML is ever injected.
function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ""));
      const L = ordered ? "ol" : "ul";
      blocks.push(
        <L key={blocks.length}>
          {items.map((t, k) => (
            <li key={k}>{inline(t)}</li>
          ))}
        </L>,
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={blocks.length}>{para.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{inline(l)}</Fragment>)}</p>);
  }
  return <>{blocks}</>;
}

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|(?<![\w*])[*_][^*_]+[*_](?![\w*]))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("`")) out.push(<code key={out.length}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={out.length}>{t.slice(2, -2)}</strong>);
    else out.push(<em key={out.length}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
