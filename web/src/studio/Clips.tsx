import { useEffect, useMemo, useState } from "react";
import { mod } from "../api";
import { Icon } from "../components/Icon";
import { toast, useStore } from "../store";
import { bump, Eyebrow, fmt, setPage } from "./App";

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
  request: { mode: "link" | "topic"; url?: string; topic?: string; objective?: string; count: number; length: string; look?: string; pacing?: string; captions?: string; style?: string; captionStyle?: string | null };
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
  const [lookId, setLookId] = useState("punchy");
  const [pacing, setPacing] = useState<string | null>(null);
  const [captions, setCaptions] = useState<string | null>(null);
  const [customize, setCustomize] = useState(false);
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

  const look = opts?.looks.find((l) => l.id === lookId);
  // What will actually be used: the look, unless customized.
  const usePacing = pacing ?? look?.pacing ?? "natural";
  const useCaptions = captions ?? look?.captions ?? "none";
  const custom = (pacing !== null && pacing !== look?.pacing) || (captions !== null && captions !== (look?.captions ?? "none"));
  const stillOf = (name: string | null) => capStyles.find((c) => c.name === name)?.still ?? null;
  const labelOf = (name: string | null) => (!name || name === "none" ? "No captions" : (capStyles.find((c) => c.name === name)?.label ?? name));
  const pacingName = opts?.pacing.find((p) => p.id === usePacing)?.name ?? usePacing;

  // Bring the chosen caption style into view in the strip when Customize opens or the look changes.
  useEffect(() => {
    if (!customize) return;
    requestAnimationFrame(() => document.querySelector(".sx-capopt.on")?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" }));
  }, [customize, lookId]);

  const pickLook = (id: string) => {
    setLookId(id);
    setPacing(null);
    setCaptions(null);
  };

  const ready = mode === "link" ? /^https?:\/\/\S+$/.test(url.trim()) : !!topic.trim();
  const go = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await mod.post("clips", "/runs", { mode, url: url.trim(), topic: topic.trim(), objective: objective.trim(), count, length, look: lookId, pacing: usePacing, captions: useCaptions });
      setUrl("");
      bump();
      document.getElementById("runs")?.scrollIntoView({ behavior: "smooth" });
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const lengthLabel = opts?.lengths.find((l) => l.id === length)?.label ?? "";

  return (
    <>
      <section className="sx-hero compact">
        <Eyebrow>CLIPPING</Eyebrow>
        <h1 className="sx-h1">
          Long videos in.
          <br />
          Short clips out.
        </h1>
        <p className="sx-lede">Three steps: where the clips come from, how they look, how many you want.</p>
      </section>

      <form
        className="sx-steps"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        {/* 01 SOURCE */}
        <section className="sx-step">
          <header className="sx-step-head">
            <span className="sx-step-n mono">01</span>
            <h2>Source</h2>
            <div className="sx-switch inline" role="tablist" aria-label="Source">
              <button type="button" role="tab" aria-selected={mode === "link"} className={mode === "link" ? "on" : ""} onClick={() => setMode("link")}>
                <Icon name="film" size={14} /> A video link
              </button>
              <button type="button" role="tab" aria-selected={mode === "topic"} className={mode === "topic" ? "on" : ""} onClick={() => setMode("topic")}>
                <Icon name="search" size={14} /> A topic to search
              </button>
            </div>
          </header>
          {mode === "link" ? (
            <label className="sx-field big">
              <span className="sx-label mono">VIDEO LINK</span>
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" autoFocus inputMode="url" />
            </label>
          ) : (
            <div className="sx-row2">
              <label className="sx-field big">
                <span className="sx-label mono">TOPIC</span>
                <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="salary negotiation" autoFocus />
              </label>
              <label className="sx-field big">
                <span className="sx-label mono">OBJECTIVE</span>
                <input value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="tactics freshers can use in an interview" />
              </label>
            </div>
          )}
          {mode === "topic" && <p className="sx-hint">We search YouTube, read the top results' transcripts and pick the best moments across them. Only the clipped seconds are downloaded.</p>}
        </section>

        {/* 02 LOOK */}
        <section className="sx-step">
          <header className="sx-step-head">
            <span className="sx-step-n mono">02</span>
            <h2>Look</h2>
            <span className="sx-step-note">How each clip is cut and captioned</span>
          </header>
          <div className="sx-looks" role="radiogroup" aria-label="Look">
            {opts?.looks.map((l) => {
              const still = stillOf(l.captions);
              const on = lookId === l.id;
              return (
                <button type="button" key={l.id} role="radio" aria-checked={on} className={`sx-look ${on ? "on" : ""}`} onClick={() => pickLook(l.id)}>
                  <span className="sx-look-frame">
                    {still ? <img src={still} alt="" loading="lazy" /> : <span className="sx-look-none mono">NO CAPTIONS</span>}
                    {on && (
                      <span className="sx-look-check" aria-hidden>
                        <Icon name="check" size={13} />
                      </span>
                    )}
                  </span>
                  <span className="sx-look-name">{l.name}</span>
                  <span className="sx-look-for">{l.forWhat}</span>
                  <span className="sx-look-meta mono">
                    {opts.pacing.find((p) => p.id === l.pacing)?.name.toUpperCase()} CUTS{l.captions ? ` · ${labelOf(l.captions).toUpperCase()}` : ""}
                  </span>
                </button>
              );
            })}
          </div>

          <button type="button" className={`sx-disclose ${customize ? "open" : ""}`} onClick={() => setCustomize((c) => !c)} aria-expanded={customize}>
            <Icon name="sliders" size={14} />
            Customize pacing and captions
            {custom && <span className="sx-tag mono">CUSTOM</span>}
            <Icon name="nextTri" size={10} />
          </button>

          {customize && opts && (
            <div className="sx-custom">
              <div>
                <span className="sx-label mono">PACING</span>
                <div className="sx-pace" role="radiogroup" aria-label="Pacing">
                  {opts.pacing.map((p) => (
                    <button type="button" key={p.id} role="radio" aria-checked={usePacing === p.id} className={usePacing === p.id ? "on" : ""} onClick={() => setPacing(p.id)}>
                      <b>{p.name}</b>
                      <span>{p.detail}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="sx-label mono">CAPTIONS</span>
                <div className="sx-capstrip" role="radiogroup" aria-label="Captions">
                  <button type="button" role="radio" aria-checked={useCaptions === "none"} className={`sx-capopt ${useCaptions === "none" ? "on" : ""}`} onClick={() => setCaptions("none")}>
                    <span className="sx-capopt-img none mono">NONE</span>
                    <span>None</span>
                  </button>
                  {capStyles.map((c) => (
                    <button type="button" key={c.name} role="radio" aria-checked={useCaptions === c.name} className={`sx-capopt ${useCaptions === c.name ? "on" : ""}`} onClick={() => setCaptions(c.name)}>
                      <span className="sx-capopt-img">{c.still ? <img src={c.still} alt="" loading="lazy" /> : null}</span>
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 03 OUTPUT */}
        <section className="sx-step">
          <header className="sx-step-head">
            <span className="sx-step-n mono">03</span>
            <h2>Output</h2>
          </header>
          <div className="sx-controls">
            <div className="sx-ctl">
              <span className="sx-label mono">HOW MANY</span>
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
              <span className="sx-label mono">LENGTH EACH</span>
              <div className="sx-pills">
                {opts?.lengths.map((l) => (
                  <button type="button" key={l.id} className={length === l.id ? "on" : ""} onClick={() => setLength(l.id)}>
                    {l.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="sx-submit">
            <p className="sx-summary">
              <b>
                {count} clip{count === 1 ? "" : "s"}
              </b>{" "}
              of {lengthLabel}, vertical · <b>{custom ? "Custom" : look?.name}</b>: {pacingName.toLowerCase()} cuts, {labelOf(useCaptions).toLowerCase()} captions
              <span className="mono sx-dim">{opts ? FINDER_NOTE[opts.finder] : ""}</span>
            </p>
            <button className="sx-btn primary" disabled={!ready || busy}>
              {mode === "link" ? "Make clips" : "Find and make clips"}
              <Icon name="nextTri" size={11} />
            </button>
          </div>
        </section>
      </form>

      <section className="sx-section" id="runs">
        <Eyebrow>YOUR CLIPS</Eyebrow>
        {!runs.length ? <p className="sx-empty">Nothing yet. Your clips appear here one by one as they're made.</p> : runs.map((r) => <RunReel key={r.id} run={r} />)}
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
          {run.request.count} × {run.request.length} · {run.request.look ?? run.request.style}
          {run.request.captions && run.request.captions !== "none" ? ` · ${run.request.captions}` : ""}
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
