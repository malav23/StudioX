import { useEffect, useMemo, useState } from "react";
import { mod } from "../api";
import { Icon } from "../components/Icon";
import { toast, useStore } from "../store";

interface Style {
  name: string;
  label: string;
  description: string;
  group: "speech" | "music";
  variants: string[];
  behind: boolean;
  still: string | null;
}
interface Render {
  id: string;
  at: string;
  style: string;
  video: string;
  preview: string | null;
  warnings: string[];
  seconds: number;
}

type Filter = "all" | "speech" | "behind" | "music";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "speech", label: "Speech" },
  { id: "behind", label: "Behind the speaker" },
  { id: "music", label: "Music & lyrics" },
];

export function CaptionsWorkspace() {
  const tick = useStore((s) => s.moduleTick);
  const job = useStore((s) => Object.values(s.jobs).find((j) => j.kind === "captions" && j.status === "running"));
  const [styles, setStyles] = useState<Style[]>([]);
  const [behindOk, setBehindOk] = useState(true);
  const [renders, setRenders] = useState<Render[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [pick, setPick] = useState("glide");
  const [variant, setVariant] = useState("");
  const [emphasis, setEmphasis] = useState<"auto" | "numbers" | "off">("auto");
  const [words, setWords] = useState("");
  const [placement, setPlacement] = useState<"auto" | "off">("auto");
  const [behind, setBehind] = useState<"auto" | "off">("auto");

  useEffect(() => {
    mod
      .get<{ styles: Style[]; behindSupported: boolean }>("captions", "/styles")
      .then((r) => {
        setStyles(r.styles);
        setBehindOk(r.behindSupported);
      })
      .catch((e) => toast(e.message, "error"));
  }, []);
  useEffect(() => {
    mod.get<Render[]>("captions", "/renders").then(setRenders).catch(() => {});
  }, [tick]);

  const shown = useMemo(
    () => styles.filter((s) => (filter === "all" ? true : filter === "behind" ? s.behind : filter === "music" ? s.group === "music" : s.group === "speech" && !s.behind)),
    [styles, filter],
  );
  const cur = styles.find((s) => s.name === pick);

  const go = async () => {
    try {
      await mod.post("captions", "/render", {
        style: variant ? `${pick}:${variant}` : pick,
        emphasis,
        emphasisWords: words,
        placement,
        behind: cur?.behind ? behind : undefined,
      });
      toast("Captions rendered. Find the file under Renders.", "info");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div className="ws ws-split">
      <div className="ws-main">
        <header className="ws-head">
          <div>
            <h1 className="ws-title">Captions</h1>
            <p className="ws-sub">
              Pick a look for the finished video. Numbers, names and key words are highlighted for you; captions move off the face and never straddle a cut.
            </p>
          </div>
        </header>
        <div className="fchips" role="tablist" aria-label="Filter styles">
          {FILTERS.map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id} className={`fchip ${filter === f.id ? "on" : ""}`} onClick={() => setFilter(f.id)}>
              {f.label}
              <span className="fchip-n">
                {f.id === "all" ? styles.length : styles.filter((s) => (f.id === "behind" ? s.behind : f.id === "music" ? s.group === "music" : s.group === "speech" && !s.behind)).length}
              </span>
            </button>
          ))}
        </div>
        <div className="style-grid">
          {shown.map((s) => (
            <button
              key={s.name}
              className={`style-card ${pick === s.name ? "on" : ""}`}
              onClick={() => {
                setPick(s.name);
                setVariant("");
              }}
              aria-pressed={pick === s.name}
            >
              <span className="style-still">
                {s.still ? <img src={s.still} alt="" loading="lazy" /> : <span className="style-nostill">{s.label}</span>}
                {s.behind && <span className="style-badge">Behind</span>}
                {s.group === "music" && <span className="style-badge">Music</span>}
              </span>
              <span className="style-name">{s.label}</span>
            </button>
          ))}
        </div>
      </div>

      <aside className="ws-side" aria-label="Caption settings">
        {cur && (
          <>
            <div className="side-block">
              <p className="eyebrow">Selected style</p>
              <h2 className="side-title">{cur.label}</h2>
              <p className="ws-sub">{cur.description}</p>
              {cur.behind && !behindOk && <p className="warn-note">Behind-the-speaker styles need macOS. Here the big word is drawn in front.</p>}
            </div>

            {!!cur.variants.length && (
              <Field label="Colourway">
                <div className="seg">
                  <button className={!variant ? "on" : ""} onClick={() => setVariant("")}>
                    Default
                  </button>
                  {cur.variants.map((v) => (
                    <button key={v} className={variant === v ? "on" : ""} onClick={() => setVariant(v)}>
                      {v[0].toUpperCase() + v.slice(1)}
                    </button>
                  ))}
                </div>
              </Field>
            )}

            <Field label="Highlights">
              <div className="seg">
                {(
                  [
                    ["auto", "Smart"],
                    ["numbers", "Numbers only"],
                    ["off", "Off"],
                  ] as const
                ).map(([v, l]) => (
                  <button key={v} className={emphasis === v ? "on" : ""} onClick={() => setEmphasis(v)}>
                    {l}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Always highlight" hint="Comma-separated, e.g. gold, $5,000">
              <input aria-label="Always highlight" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Words to highlight" />
            </Field>
            <Field label="Placement">
              <div className="seg">
                <button className={placement === "auto" ? "on" : ""} onClick={() => setPlacement("auto")}>
                  Avoid face & hands
                </button>
                <button className={placement === "off" ? "on" : ""} onClick={() => setPlacement("off")}>
                  Style default
                </button>
              </div>
            </Field>
            {cur.behind && (
              <Field label="Giant word">
                <div className="seg">
                  <button className={behind === "auto" ? "on" : ""} onClick={() => setBehind("auto")}>
                    Behind the speaker
                  </button>
                  <button className={behind === "off" ? "on" : ""} onClick={() => setBehind("off")}>
                    In front
                  </button>
                </div>
              </Field>
            )}

            <div className="side-block">
              <button className="primary wide" onClick={go} disabled={!!job}>
                {job ? `Rendering… ${Math.round(job.progress * 100)}%` : `Render with ${cur.label}`}
              </button>
              {job && (
                <div className="bar">
                  <div style={{ width: `${Math.round(job.progress * 100)}%` }} />
                </div>
              )}
              <p className="fine">
                Renders your current edit with its own captions turned off, then adds these. The first render installs the caption renderer, which takes a few minutes.
              </p>
            </div>
          </>
        )}

        <div className="side-block">
          <p className="eyebrow">Renders</p>
          {!renders.length ? (
            <p className="fine">Nothing rendered yet.</p>
          ) : (
            <ul className="renders">
              {renders.map((r) => (
                <li key={r.id}>
                  {r.preview ? <img src={`/api/m/captions/preview/${r.preview}`} alt="" /> : <span className="render-ph" />}
                  <span className="render-main">
                    <span className="render-name">{r.style}</span>
                    <span className="render-meta">{new Date(r.at).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span>
                  </span>
                  <a className="icon-link" href={`/exports/${encodeURIComponent(r.video)}`} target="_blank" rel="noreferrer" title="Open video">
                    <Icon name="external" size={14} />
                  </a>
                  <a className="icon-link" href={`/exports/${encodeURIComponent(r.video)}?download`} title="Download">
                    <Icon name="download" size={14} />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="fine licence">Caption renderer: Remotion. Free for individuals and teams of up to 3; larger companies need a Remotion company licence.</p>
      </aside>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}
