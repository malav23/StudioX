import { useEffect, useMemo, useState } from "react";
import { mod } from "../api";
import { Icon } from "../components/Icon";
import { toast, useStore } from "../store";
import { bump, Eyebrow, fmt, setPage } from "./App";

interface Style {
  id: string;
  name: string;
  look: string;
  tags: string[];
}
interface Options {
  styles: Style[];
  lengths: { id: string; label: string }[];
  finder: "api" | "claude" | "local";
}
interface CaptionStyle {
  name: string;
  label: string;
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
  request: { mode: "link" | "topic"; url?: string; topic?: string; objective?: string; count: number; length: string; style: string; captionStyle?: string | null };
  status: "running" | "done" | "error";
  stage: string;
  progress: number;
  error?: string;
  finder?: string;
  sources: Source[];
  clips: Clip[];
}

const FINDER_NOTE: Record<Options["finder"], string> = {
  api: "Moments picked by your clipping API",
  claude: "Moments picked by Claude",
  local: "Moments picked by the built-in scorer",
};

export function ClipsPage() {
  const tick = useStore((s) => s.moduleTick);
  const [opts, setOpts] = useState<Options | null>(null);
  const [capStyles, setCapStyles] = useState<CaptionStyle[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [mode, setMode] = useState<"link" | "topic">("link");
  const [url, setUrl] = useState("");
  const [topic, setTopic] = useState("");
  const [objective, setObjective] = useState("");
  const [count, setCount] = useState(3);
  const [length, setLength] = useState("medium");
  const [style, setStyle] = useState("punchy");
  const [captionStyle, setCaptionStyle] = useState<string>("");
  const [busy, setBusy] = useState(false);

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

  const ready = mode === "link" ? /^https?:\/\/\S+$/.test(url.trim()) : !!topic.trim();
  const go = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await mod.post("clips", "/runs", { mode, url: url.trim(), topic: topic.trim(), objective: objective.trim(), count, length, style, captionStyle: captionStyle || null });
      setUrl("");
      bump();
      document.getElementById("runs")?.scrollIntoView({ behavior: "smooth" });
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="sx-hero">
        <Eyebrow>CLIPPING</Eyebrow>
        <h1 className="sx-h1">
          Long videos in.
          <br />
          Short clips out.
        </h1>
        <p className="sx-lede">Paste a video, or name a topic and let it search YouTube. Every clip comes back cut, reframed to vertical and edited in the style you pick.</p>

        <div className="sx-switch" role="tablist" aria-label="Source">
          <button role="tab" aria-selected={mode === "link"} className={mode === "link" ? "on" : ""} onClick={() => setMode("link")}>
            <Icon name="film" size={14} /> From a link
          </button>
          <button role="tab" aria-selected={mode === "topic"} className={mode === "topic" ? "on" : ""} onClick={() => setMode("topic")}>
            <Icon name="search" size={14} /> From a topic
          </button>
        </div>

        <form
          className="sx-console"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          {mode === "link" ? (
            <label className="sx-field big">
              <span className="sx-label mono">VIDEO LINK</span>
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" autoFocus inputMode="url" />
            </label>
          ) : (
            <div className="sx-row2">
              <label className="sx-field big">
                <span className="sx-label mono">TOPIC</span>
                <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. salary negotiation" autoFocus />
              </label>
              <label className="sx-field big">
                <span className="sx-label mono">OBJECTIVE</span>
                <input value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="e.g. tactics freshers can use in an interview" />
              </label>
            </div>
          )}

          <div className="sx-controls">
            <div className="sx-ctl">
              <span className="sx-label mono">CLIPS</span>
              <div className="sx-stepper">
                <button type="button" onClick={() => setCount((c) => Math.max(1, c - 1))} aria-label="Fewer clips">
                  −
                </button>
                <span className="mono">{String(count).padStart(2, "0")}</span>
                <button type="button" onClick={() => setCount((c) => Math.min(10, c + 1))} aria-label="More clips">
                  +
                </button>
              </div>
            </div>
            <div className="sx-ctl">
              <span className="sx-label mono">LENGTH</span>
              <div className="sx-pills">
                {opts?.lengths.map((l) => (
                  <button type="button" key={l.id} className={length === l.id ? "on" : ""} onClick={() => setLength(l.id)}>
                    {l.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="sx-ctl grow">
              <span className="sx-label mono">CAPTIONS</span>
              <select value={captionStyle} onChange={(e) => setCaptionStyle(e.target.value)} aria-label="Caption style">
                <option value="">From the edit style</option>
                {capStyles.map((s) => (
                  <option key={s.name} value={s.name}>
                    subtle · {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="sx-label mono sx-styles-label">EDIT STYLE</div>
          <div className="sx-cards" role="radiogroup" aria-label="Edit style">
            {opts?.styles.map((s, i) => (
              <button type="button" key={s.id} role="radio" aria-checked={style === s.id} className={`sx-card ${style === s.id ? "on" : ""}`} onClick={() => setStyle(s.id)}>
                <span className="sx-card-top">
                  <span className="sx-tag mono">STYLE</span>
                  <span className="mono sx-ref">EDT-{String(i + 1).padStart(2, "0")}</span>
                  <span className="sx-card-name">{s.name}</span>
                </span>
                <span className="sx-card-look">{s.look}</span>
                <span className="sx-card-tags mono">{s.tags.join(" · ")}</span>
              </button>
            ))}
          </div>

          <div className="sx-submit">
            <span className="mono sx-dim">{opts ? FINDER_NOTE[opts.finder] : ""}</span>
            <button className="sx-btn primary" disabled={!ready || busy}>
              {mode === "link" ? `Make ${count} clip${count === 1 ? "" : "s"}` : `Find ${count} clip${count === 1 ? "" : "s"}`}
              <Icon name="nextTri" size={11} />
            </button>
          </div>
        </form>
      </section>

      <section className="sx-section" id="runs">
        <Eyebrow>YOUR CLIPS</Eyebrow>
        {!runs.length ? (
          <p className="sx-empty">Nothing yet. Your first clips will appear here as they're made, one by one.</p>
        ) : (
          runs.map((r) => <RunReel key={r.id} run={r} />)
        )}
      </section>
    </>
  );
}

function RunReel({ run }: { run: Run }) {
  const title = run.request.mode === "link" ? (run.sources[0]?.title ?? run.request.url) : run.request.topic;
  const sourceOf = useMemo(() => Object.fromEntries(run.sources.map((s) => [s.id, s])), [run.sources]);
  const remove = async () => {
    try {
      await mod.del("clips", `/runs/${run.id}`);
      bump();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <article className={`sx-reel ${run.status}`}>
      <header className="sx-reel-head">
        <span className="sx-tag mono">{run.request.mode === "link" ? "LINK" : "TOPIC"}</span>
        <span className="mono sx-ref">{run.id.toUpperCase().replace("RUN", "RUN-")}</span>
        <span className="sx-reel-title">{title}</span>
        <span className="mono sx-dim">
          {run.request.count} × {run.request.length} · {run.request.style}
          {run.request.captionStyle ? ` · ${run.request.captionStyle}` : ""}
        </span>
        {run.status !== "running" && (
          <button className="sx-icon" onClick={remove} title="Delete these clips" aria-label="Delete these clips">
            <Icon name="trash" size={13} />
          </button>
        )}
      </header>

      {run.status === "running" && (
        <div className="sx-progress">
          <div className="sx-bar">
            <i style={{ width: `${Math.round(run.progress * 100)}%` }} />
          </div>
          <span className="mono">{run.stage}</span>
        </div>
      )}
      {run.status === "error" && <p className="sx-error">{run.error}</p>}

      {run.request.mode === "topic" && !!run.sources.length && (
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

      {!!run.clips.length && (
        <div className="sx-clips">
          {run.clips.map((c, i) => (
            <ClipCard key={c.id} run={run} clip={c} n={i + 1} source={sourceOf[c.sourceId]} />
          ))}
        </div>
      )}
    </article>
  );
}

function ClipCard({ run, clip: c, n, source }: { run: Run; clip: Clip; n: number; source?: Source }) {
  const [hover, setHover] = useState(false);
  const base = `/api/m/clips/file/${run.id}/${c.id}`;
  const video = c.video ? `${base}/${c.video.split("/").pop()}` : null;
  const thumb = c.thumb ? `${base}/${c.thumb.split("/").pop()}` : null;
  return (
    <div className={`sx-clip ${c.status}`} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="sx-clip-frame">
        {c.status === "done" && video ? (
          hover ? (
            <video src={video} autoPlay muted loop playsInline poster={thumb ?? undefined} />
          ) : (
            thumb && <img src={thumb} alt="" />
          )
        ) : (
          <div className="sx-clip-wait">
            {c.status === "error" ? <span className="mono">FAILED</span> : c.status === "rendering" ? <span className="sx-spin" /> : <span className="mono">QUEUED</span>}
            <span className="mono sx-dim">{c.status === "error" ? c.error : c.stage}</span>
          </div>
        )}
        <span className="sx-clip-n mono">{String(n).padStart(2, "0")}</span>
        {c.status === "done" && <span className="sx-clip-dur mono">{fmt(c.duration ?? c.end - c.start)}</span>}
      </div>
      <div className="sx-clip-body">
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
            <button className="sx-btn sm ghost" onClick={() => setPage("captions", { captionInput: { input: `clip:${run.id}/${c.id}/${c.video!.split("/").pop()}`, name: c.title, url: video } })}>
              <Icon name="captions" size={13} /> Captions
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
