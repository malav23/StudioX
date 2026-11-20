import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mod } from "../api";
import { Icon } from "../components/Icon";
import { toast, useStore } from "../store";
import { bump, fmt, setPage, useDismiss } from "./App";
import { inputKind } from "../../../src/modules/clips/links";

interface Look {
  id: string;
  name: string;
  forWhat: string;
  pacing: string;
  captions: string | null;
}
interface Pacing {
  id: string;
  name: string;
  detail: string;
}
interface Options {
  looks: Look[];
  pacing: Pacing[];
  lengths: { id: string; label: string }[];
  finder: "api" | "claude" | "local";
}
interface CaptionStyle {
  name: string;
  label: string;
  description: string;
  still: string | null;
  group: string;
}
interface Source {
  id: string;
  url: string;
  title: string;
  channel: string;
  duration: number;
  views: number;
  thumbnail: string | null;
}
interface Clip {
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
  video?: string;
  thumb?: string;
  duration?: number;
  error?: string;
}
interface Run {
  id: string;
  createdAt: string;
  request: { mode: "link" | "topic" | "website"; url?: string; topic?: string; objective?: string; count: number; length: string; look?: string; pacing?: string; captions?: string; style?: string };
  status: "running" | "done" | "error";
  stage: string;
  progress: number;
  error?: string;
  finder?: string;
  sources: Source[];
  clips: Clip[];
  site?: { url: string; title: string; siteName: string; description: string; image: string | null };
  brief?: { topic: string; objective: string; queries: string[]; by: "claude" | "page" };
}

const asUrl = (s: string) => (/^https?:\/\//i.test(s.trim()) ? s.trim() : `https://${s.trim()}`);

const MODE_ICON: Record<Run["request"]["mode"], string> = { link: "film", topic: "search", website: "globe" };
const hostOf = (u?: string) => {
  try {
    return new URL(u ?? "").hostname.replace(/^www\./, "");
  } catch {
    return u ?? "";
  }
};
function runTitle(r: Run): string {
  if (r.request.mode === "link") return r.sources[0]?.title ?? r.request.url ?? "";
  if (r.request.mode === "website") return r.site?.title ?? hostOf(r.request.url);
  return r.request.topic ?? "";
}

const clipFile = (run: Run, c: Clip, f?: string) => (f ? `/api/m/clips/file/${run.id}/${c.id}/${f.split("/").pop()}` : null);

export function ClipsPage() {
  const tick = useStore((s) => s.moduleTick);
  const [opts, setOpts] = useState<Options | null>(null);
  const [capStyles, setCapStyles] = useState<CaptionStyle[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    mod.get<Options>("clips", "/options").then(setOpts).catch((e) => toast(e.message, "error"));
    mod
      .get<{ styles: CaptionStyle[] }>("captions", "/styles")
      .then((r) => setCapStyles(r.styles.filter((s) => s.group !== "music")))
      .catch(() => {});
  }, []);
  useEffect(() => {
    mod.get<Run[]>("clips", "/runs").then(setRuns).catch(() => {});
  }, [tick]);

  const run = runs.find((r) => r.id === selected) ?? null;

  return (
    <div className="sx-work">
      <History runs={runs} selected={selected} onSelect={setSelected} />
      <main className="sx-canvas">
        {run ? (
          <RunView run={run} onNew={() => setSelected(null)} />
        ) : (
          opts && <Composer opts={opts} capStyles={capStyles} onStarted={(id) => setSelected(id)} recent={runs} />
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- history

function History({ runs, selected, onSelect }: { runs: Run[]; selected: string | null; onSelect: (id: string | null) => void }) {
  return (
    <aside className="sx-side" aria-label="History">
      <button className={`sx-new ${selected === null ? "on" : ""}`} onClick={() => onSelect(null)}>
        <Icon name="plus" size={15} />
        New clips
      </button>
      <p className="sx-side-label mono">HISTORY</p>
      {!runs.length && <p className="sx-side-empty">Your clip runs will be listed here.</p>}
      <ul className="sx-hist">
        {runs.map((r) => {
          const done = r.clips.filter((c) => c.status === "done");
          const thumb = done[0] ? clipFile(r, done[0], done[0].thumb) : (r.site?.image ?? r.sources[0]?.thumbnail ?? null);
          const title = runTitle(r);
          return (
            <li key={r.id}>
              <button className={`sx-hist-item ${selected === r.id ? "on" : ""}`} onClick={() => onSelect(r.id)}>
                <span className="sx-hist-thumb">{thumb ? <img src={thumb} alt="" referrerPolicy="no-referrer" /> : <Icon name={MODE_ICON[r.request.mode]} size={14} />}</span>
                <span className="sx-hist-main">
                  <span className="sx-hist-title">{title}</span>
                  <span className="sx-hist-meta mono">
                    {r.status === "running" ? (
                      <>
                        <span className="rec" /> {Math.round(r.progress * 100)}%
                      </>
                    ) : r.status === "error" && !done.length ? (
                      <span className="sx-bad">FAILED</span>
                    ) : (
                      `${done.length} CLIP${done.length === 1 ? "" : "S"}${r.request.look ?? r.request.style ? ` · ${(r.request.look ?? r.request.style)!.toUpperCase()}` : ""}`
                    )}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

// ---------------------------------------------------------------- composer

function Composer({ opts, capStyles, onStarted, recent }: { opts: Options; capStyles: CaptionStyle[]; onStarted: (id: string) => void; recent: Run[] }) {
  const [text, setText] = useState("");
  const [goal, setGoal] = useState("");
  const [count, setCount] = useState(3);
  const [length, setLength] = useState("medium");
  const [lookId, setLookId] = useState("clean");
  const [pacing, setPacing] = useState<string | null>(null);
  const [captions, setCaptions] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const kind = inputKind(text);
  const link = kind === "video";
  const site = kind === "website";
  const topic = kind === "topic";

  const look = opts.looks.find((l) => l.id === lookId)!;
  const usePacing = pacing ?? look.pacing;
  const useCaptions = captions ?? look.captions ?? "none";
  const custom = (pacing !== null && pacing !== look.pacing) || (captions !== null && captions !== (look.captions ?? "none"));

  const go = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const r = await mod.post<Run>("clips", "/runs", {
        mode: link ? "link" : site ? "website" : "topic",
        url: link || site ? asUrl(text) : undefined,
        topic: topic ? text.trim() : undefined,
        objective: topic || site ? goal.trim() || undefined : undefined,
        count,
        length,
        look: lookId,
        pacing: usePacing,
        captions: useCaptions,
      });
      bump();
      onStarted(r.id);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const latest = recent.flatMap((r) => r.clips.filter((c) => c.status === "done").map((c) => ({ r, c }))).slice(0, 8);

  return (
    <div className="sx-compose-wrap">
      <div className="sx-compose-head">
        <h1>What should we clip?</h1>
        <p>Paste a video to clip it, a website to find clips about it, or type a topic.</p>
      </div>

      <form
        className={`sx-composer ${kind !== "empty" ? "is-set" : ""}`}
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <div className="sx-composer-input">
          <span className="sx-mode-badge mono">{link ? "VIDEO" : site ? "WEBSITE" : topic ? "TOPIC" : "AUTO"}</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="A video link, a website, or a topic"
            aria-label="Video link, website or topic"
            autoFocus
          />
        </div>
        {(topic || site) && (
          <div className="sx-composer-goal">
            <span className="mono">GOAL</span>
            <input
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder={site ? "Optional: what the clips should do for this site, e.g. explain the product to founders" : "Optional: what the clips should achieve, e.g. tactics to use in an interview"}
              aria-label="Goal"
            />
          </div>
        )}
        {site && <p className="sx-composer-note">We'll read this site, work out what it's about and find matching moments on YouTube.</p>}
        <div className="sx-chips">
          <LookChip opts={opts} capStyles={capStyles} look={look} usePacing={usePacing} useCaptions={useCaptions} custom={custom} onLook={(id) => (setLookId(id), setPacing(null), setCaptions(null))} onPacing={setPacing} onCaptions={setCaptions} />
          <Chip label={`${count} clip${count === 1 ? "" : "s"}`} icon="layers">
            {(close) => (
              <div className="sx-menu">
                {[1, 2, 3, 5, 8, 10].map((n) => (
                  <button type="button" key={n} className={count === n ? "on" : ""} onClick={() => (setCount(n), close())}>
                    {n} clip{n === 1 ? "" : "s"}
                  </button>
                ))}
              </div>
            )}
          </Chip>
          <Chip label={opts.lengths.find((l) => l.id === length)?.label ?? ""} icon="history">
            {(close) => (
              <div className="sx-menu">
                {opts.lengths.map((l) => (
                  <button type="button" key={l.id} className={length === l.id ? "on" : ""} onClick={() => (setLength(l.id), close())}>
                    {l.label} <span className="mono sx-dim">{l.id}</span>
                  </button>
                ))}
              </div>
            )}
          </Chip>
          <span className="sx-chip-static mono">9:16</span>
          <button className="sx-go" disabled={!text.trim() || busy} aria-label="Make clips">
            {busy ? <span className="sx-spin sm" /> : <Icon name="arrowUp" size={17} />}
          </button>
        </div>
      </form>
      <p className="sx-compose-foot mono">
        {opts.finder === "local" ? "MOMENTS: BUILT-IN SCORER" : opts.finder === "claude" ? "MOMENTS: CLAUDE" : "MOMENTS: YOUR API"} · ONLY THE CLIPPED SECONDS ARE DOWNLOADED
      </p>

      {!!latest.length && (
        <section className="sx-recent">
          <p className="sx-side-label mono">RECENT CLIPS</p>
          <div className="sx-recent-row">
            {latest.map(({ r, c }) => (
              <a key={c.id} className="sx-recent-item" href={clipFile(r, c, c.video) ?? undefined} target="_blank" rel="noreferrer" title={c.title}>
                <img src={clipFile(r, c, c.thumb) ?? ""} alt="" />
                <span>{c.title}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** A chip that opens a small popover. */
function Chip({ label, icon, children, wide }: { label: React.ReactNode; icon: string; children: (close: () => void) => React.ReactNode; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref);
  return (
    <div className="sx-chipwrap" ref={ref}>
      <button type="button" className={`sx-chipbtn ${open ? "open" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Icon name={icon} size={13} />
        {label}
        <Icon name="nextTri" size={8} />
      </button>
      {open && <div className={`sx-pop ${wide ? "wide" : ""}`}>{children(close)}</div>}
    </div>
  );
}

function LookChip(p: {
  opts: Options;
  capStyles: CaptionStyle[];
  look: Look;
  usePacing: string;
  useCaptions: string;
  custom: boolean;
  onLook: (id: string) => void;
  onPacing: (id: string) => void;
  onCaptions: (id: string) => void;
}) {
  const { opts, capStyles, look, usePacing, useCaptions, custom } = p;
  const [hover, setHover] = useState<string | null>(null);
  const shownLook = opts.looks.find((l) => l.id === hover) ?? look;
  const shownCaptions = hover ? (shownLook.captions ?? "none") : useCaptions;
  const style = capStyles.find((c) => c.name === shownCaptions);
  const current = capStyles.find((c) => c.name === useCaptions);
  const pacingName = (id: string) => opts.pacing.find((x) => x.id === id)?.name ?? id;
  return (
    <Chip
      wide
      icon="captions"
      label={
        <>
          <span className="sx-chip-swatch">{current?.still && <img src={current.still} alt="" />}</span>
          {custom ? "Custom look" : look.name}
        </>
      }
    >
      {() => (
        <div className="sx-lookpanel">
          <div className="sx-looklist" role="radiogroup" aria-label="Look" onMouseLeave={() => setHover(null)}>
            {opts.looks.map((l) => (
              <button
                type="button"
                key={l.id}
                role="radio"
                aria-checked={l.id === look.id}
                className={l.id === look.id ? "on" : ""}
                onMouseEnter={() => setHover(l.id)}
                onFocus={() => setHover(l.id)}
                onClick={() => p.onLook(l.id)}
              >
                <span className="sx-looklist-name">{l.name}</span>
                <span className="sx-looklist-for">{l.forWhat}</span>
                {l.id === look.id && <Icon name="check" size={13} />}
              </button>
            ))}
          </div>
          <div className="sx-lookprev">
            <div className="sx-phone">
              {style?.still ? <img src={style.still} alt="" /> : <span className="mono">NO CAPTIONS</span>}
              <span className="sx-phone-tag mono">PREVIEW</span>
            </div>
            <p className="sx-lookprev-name">{hover ? shownLook.name : custom ? "Custom" : look.name}</p>
            <p className="sx-lookprev-meta mono">
              {pacingName(hover ? shownLook.pacing : usePacing).toUpperCase()} CUTS · {(style?.label ?? "No").toUpperCase()} CAPTIONS
            </p>
            {style?.description && <p className="sx-lookprev-desc">{style.description}</p>}
          </div>
          <div className="sx-lookfoot">
            <div>
              <span className="mono sx-dim">PACING</span>
              <div className="sx-seg">
                {opts.pacing.map((x) => (
                  <button type="button" key={x.id} className={usePacing === x.id ? "on" : ""} onClick={() => p.onPacing(x.id)} title={x.detail}>
                    {x.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="mono sx-dim">CAPTIONS</span>
              <select value={useCaptions} onChange={(e) => p.onCaptions(e.target.value)} aria-label="Caption style">
                <option value="none">None</option>
                {capStyles.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}
    </Chip>
  );
}

// ---------------------------------------------------------------- run view

const PHASES = [
  { label: "Find sources", until: 0.08 },
  { label: "Read transcripts", until: 0.28 },
  { label: "Pick moments", until: 0.32 },
  { label: "Make clips", until: 1 },
];

function RunView({ run, onNew }: { run: Run; onNew: () => void }) {
  const title = runTitle(run);
  const done = run.clips.filter((c) => c.status === "done").length;
  const phase = run.status === "running" ? PHASES.findIndex((p) => run.progress <= p.until) : run.status === "done" ? PHASES.length : PHASES.findIndex((p) => run.progress <= p.until);
  const sourceOf = useMemo(() => Object.fromEntries(run.sources.map((s) => [s.id, s])), [run.sources]);
  const remove = async () => {
    try {
      await mod.del("clips", `/runs/${run.id}`);
      bump();
      onNew();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div className="sx-run">
      <header className="sx-run-head">
        <div>
          <p className="mono sx-dim">
            {run.request.mode === "link" ? "FROM A VIDEO" : run.request.mode === "website" ? "FROM A WEBSITE" : "FROM A TOPIC"} · {new Date(run.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }).toUpperCase()}
          </p>
          <h1>{title}</h1>
          {run.request.mode !== "website" && run.request.objective && <p className="sx-run-goal">Goal: {run.request.objective}</p>}
          <p className="sx-run-meta mono">
            {run.request.count} × {run.request.length} · {(run.request.look ?? run.request.style ?? "").toUpperCase()}
            {run.request.pacing ? ` · ${run.request.pacing.toUpperCase()} CUTS` : ""}
            {run.request.captions && run.request.captions !== "none" ? ` · ${run.request.captions.toUpperCase()} CAPTIONS` : ""}
          </p>
        </div>
        {run.status !== "running" && (
          <button className="sx-icon" onClick={remove} title="Delete this run" aria-label="Delete this run">
            <Icon name="trash" size={15} />
          </button>
        )}
      </header>

      <ol className="sx-pipe" aria-label="Progress">
        {PHASES.map((p, i) => {
          const state = run.status === "error" && i === phase ? "bad" : i < phase ? "done" : i === phase ? (run.status === "running" ? "now" : "todo") : "todo";
          return (
            <li key={p.label} className={state}>
              <span className="sx-pipe-dot">{state === "done" ? <Icon name="check" size={11} /> : state === "now" ? <span className="rec" /> : state === "bad" ? "!" : i + 1}</span>
              <span className="sx-pipe-label">{p.label}</span>
              {p.label === "Make clips" && run.clips.length > 0 && (
                <span className="mono sx-dim">
                  {done}/{run.clips.length}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {run.status === "running" && <p className="sx-run-stage mono">{run.stage}</p>}
      {run.status === "error" && <p className="sx-error">{run.error}</p>}

      {run.site && (
        <div className="sx-site">
          <a className="sx-site-card" href={run.site.url} target="_blank" rel="noreferrer">
            {run.site.image ? <img src={run.site.image} alt="" referrerPolicy="no-referrer" /> : <span className="sx-site-ph"><Icon name="globe" size={18} /></span>}
            <span>
              <span className="mono sx-dim">{run.site.siteName.toUpperCase()}</span>
              <b>{run.site.title}</b>
              {run.site.description && <span className="sx-site-desc">{run.site.description}</span>}
            </span>
          </a>
          {run.brief && (
            <div className="sx-brief">
              <p className="mono sx-dim">{run.brief.by === "claude" ? "CLAUDE READ IT AS" : "READ FROM THE PAGE AS"}</p>
              <p className="sx-brief-topic">{run.brief.topic}</p>
              <p className="sx-brief-obj">{run.brief.objective}</p>
              <div className="sx-brief-q">
                {run.brief.queries.map((q) => (
                  <span key={q} className="mono">
                    <Icon name="search" size={11} /> {q}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {run.request.mode !== "link" && !!run.sources.length && (
        <div className="sx-sources">
          {run.sources.map((s) => (
            <a key={s.id} href={s.url} target="_blank" rel="noreferrer" className="sx-source" title={s.title}>
              {s.thumbnail && <img src={s.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" />}
              <span>
                <b>{s.title}</b>
                <span className="mono sx-dim">
                  {s.channel} · {fmt(s.duration)}
                </span>
              </span>
            </a>
          ))}
        </div>
      )}

      <div className="sx-clips">
        {run.clips.map((c, i) => (
          <ClipCard key={c.id} run={run} clip={c} n={i + 1} source={sourceOf[c.sourceId]} />
        ))}
        {run.status === "running" && !run.clips.length && Array.from({ length: Math.min(4, run.request.count) }, (_, k) => <div key={k} className="sx-clip ghost" aria-hidden />)}
      </div>
    </div>
  );
}

function ClipCard({ run, clip: c, n, source }: { run: Run; clip: Clip; n: number; source?: Source }) {
  const [hover, setHover] = useState(false);
  const video = clipFile(run, c, c.video);
  const thumb = clipFile(run, c, c.thumb);
  return (
    <div className={`sx-clip ${c.status}`} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="sx-clip-frame">
        {c.status === "done" && video ? (
          hover ? <video src={video} autoPlay muted loop playsInline poster={thumb ?? undefined} /> : thumb && <img src={thumb} alt="" />
        ) : (
          <div className="sx-clip-wait">
            {c.status === "error" ? <span className="mono sx-bad">FAILED</span> : c.status === "rendering" ? <span className="sx-spin" /> : <span className="mono">QUEUED</span>}
            <span className="mono sx-dim">{c.status === "error" ? c.error : c.stage}</span>
          </div>
        )}
        <span className="sx-clip-n mono">{String(n).padStart(2, "0")}</span>
        {c.status === "done" && <span className="sx-clip-dur mono">{fmt(c.duration ?? c.end - c.start)}</span>}
      </div>
      <p className="sx-clip-title">{c.title}</p>
      <p className="sx-clip-why">{c.reason}</p>
      <p className="mono sx-dim sx-clip-src">
        {source ? `${source.channel || "source"} · ` : ""}
        {fmt(c.start)}–{fmt(c.end)}
      </p>
      {c.status === "done" && video && (
        <div className="sx-clip-actions">
          <a className="sx-btn sm" href={`${video}?download`}>
            <Icon name="download" size={13} /> Download
          </a>
          <button className="sx-btn sm ghost" onClick={() => setPage("captions", { captionInput: { input: `clip:${run.id}/${c.id}/${c.video!.split("/").pop()}`, name: c.title, url: video } })} title="Restyle captions">
            <Icon name="captions" size={13} /> Restyle
          </button>
        </div>
      )}
    </div>
  );
}
