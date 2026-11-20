import { useEffect, useMemo, useRef, useState } from "react";
import { mod } from "../api";
import { Icon } from "../components/Icon";
import { toast, useStore } from "../store";
import { bump, Eyebrow, type CaptionInput } from "./App";

interface Style {
  name: string;
  label: string;
  description: string;
  group: "speech" | "music";
  variants: string[];
  behind: boolean;
  still: string | null;
}
interface Job {
  id: string;
  at: string;
  name: string;
  style: string;
  status: "running" | "done" | "error";
  progress: number;
  error?: string;
  video?: string;
  preview?: string | null;
}
interface Run {
  id: string;
  clips: { id: string; title: string; status: string; video?: string; thumb?: string }[];
}

type Filter = "all" | "speech" | "behind" | "music";
const FILTERS: { id: Filter; label: string; icon: string }[] = [
  { id: "all", label: "All styles", icon: "captions" },
  { id: "speech", label: "Talking head", icon: "mic" },
  { id: "behind", label: "Behind the speaker", icon: "layers" },
  { id: "music", label: "Music + lyrics", icon: "audio" },
];
const inFilter = (s: Style, f: Filter) => (f === "all" ? true : f === "behind" ? s.behind : f === "music" ? s.group === "music" : s.group === "speech" && !s.behind);

export function CaptionsPage({ preset, onUsed }: { preset: CaptionInput | null; onUsed: () => void }) {
  const tick = useStore((s) => s.moduleTick);
  const [styles, setStyles] = useState<Style[]>([]);
  const [behindOk, setBehindOk] = useState(true);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [clips, setClips] = useState<CaptionInput[]>([]);
  const [video, setVideo] = useState<CaptionInput | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [pick, setPick] = useState("glide");
  const [variant, setVariant] = useState("");
  const [emphasis, setEmphasis] = useState<"auto" | "numbers" | "off">("auto");
  const [words, setWords] = useState("");
  const [uploading, setUploading] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);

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
    if (preset) {
      setVideo(preset);
      onUsed();
    }
  }, [preset, onUsed]);
  useEffect(() => {
    mod.get<Job[]>("captions", "/jobs").then(setJobs).catch(() => {});
    mod
      .get<Run[]>("clips", "/runs")
      .then((runs) =>
        setClips(
          runs.flatMap((r) =>
            r.clips
              .filter((c) => c.status === "done" && c.video)
              .map((c) => {
                const file = c.video!.split("/").pop()!;
                return { input: `clip:${r.id}/${c.id}/${file}`, name: c.title, url: `/api/m/clips/file/${r.id}/${c.id}/${file}` };
              }),
          ),
        ),
      )
      .catch(() => {});
  }, [tick]);

  const cur = styles.find((s) => s.name === pick);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, styles.filter((s) => inFilter(s, f.id)).length])), [styles]);
  const running = jobs.find((j) => j.status === "running");

  const upload = async (f: File) => {
    setUploading(0.01);
    try {
      const res = await new Promise<{ input: string; name: string }>((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open("POST", `/api/m/captions/upload?name=${encodeURIComponent(f.name)}`);
        x.upload.onprogress = (e) => e.lengthComputable && setUploading(Math.max(0.01, e.loaded / e.total));
        x.onload = () => (x.status < 300 ? resolve(JSON.parse(x.responseText)) : reject(new Error(JSON.parse(x.responseText || "{}").error ?? `Upload failed (${x.status})`)));
        x.onerror = () => reject(new Error("Upload failed"));
        x.send(f);
      });
      setVideo({ input: res.input, name: f.name, url: URL.createObjectURL(f) });
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setUploading(0);
    }
  };

  const go = async () => {
    if (!video) return;
    try {
      await mod.post("captions", "/jobs", { input: video.input, name: video.name, style: variant ? `${pick}:${variant}` : pick, emphasis, emphasisWords: words });
      bump();
      document.getElementById("cap-results")?.scrollIntoView({ behavior: "smooth" });
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <>
      <section className="sx-hero">
        <Eyebrow>SUBTLE</Eyebrow>
        <h1 className="sx-h1">
          Captions that
          <br />
          move with you.
        </h1>
        <p className="sx-lede">{styles.length || 39} animated styles. Numbers, names and the words that matter are highlighted for you, and captions step off the face and never straddle a cut.</p>
      </section>

      <section className="sx-section narrow">
        <Eyebrow>01 · VIDEO</Eyebrow>
        {video ? (
          <div className="sx-picked">
            <video src={video.url} muted playsInline controls />
            <div>
              <span className="sx-label mono">SELECTED</span>
              <p className="sx-picked-name">{video.name}</p>
              <button className="sx-btn sm ghost" onClick={() => setVideo(null)}>
                Choose another
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              className={`sx-drop ${drag ? "over" : ""}`}
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                const f = e.dataTransfer.files[0];
                if (f) void upload(f);
              }}
            >
              {uploading ? (
                <>
                  <span className="mono">UPLOADING {Math.round(uploading * 100)}%</span>
                  <span className="sx-bar">
                    <i style={{ width: `${uploading * 100}%` }} />
                  </span>
                </>
              ) : (
                <>
                  <Icon name="upload" size={20} />
                  <span>Drop a video here, or click to choose one</span>
                  <span className="mono sx-dim">MP4 · MOV · WEBM — talking-head works best</span>
                </>
              )}
            </button>
            <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            {!!clips.length && (
              <>
                <p className="sx-label mono sx-or">OR ONE OF YOUR CLIPS</p>
                <div className="sx-cliprow">
                  {clips.slice(0, 12).map((c) => (
                    <button key={c.input} className="sx-mini" onClick={() => setVideo(c)} title={c.name}>
                      <img src={c.url.replace(/clip(\.captioned)?\.mp4$/, "thumb.jpg")} alt="" />
                      <span>{c.name}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </section>

      <section className="sx-section">
        <Eyebrow>02 · STYLE</Eyebrow>
        <div className="sx-filters">
          {FILTERS.map((f) => (
            <button key={f.id} className={`sx-chip ${filter === f.id ? "on" : ""}`} onClick={() => setFilter(f.id)}>
              <Icon name={f.icon} size={13} />
              {f.label}
              <span className="mono">{counts[f.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="sx-gallery">
          {styles
            .filter((s) => inFilter(s, filter))
            .map((s, i) => (
              <button
                key={s.name}
                className={`sx-still ${pick === s.name ? "on" : ""}`}
                onClick={() => {
                  setPick(s.name);
                  setVariant("");
                }}
                aria-pressed={pick === s.name}
              >
                <span className="sx-still-img">
                  {s.still ? <img src={s.still} alt="" loading="lazy" /> : <span className="sx-still-ph">{s.label}</span>}
                </span>
                <span className="sx-still-cap">
                  <span className="mono sx-ref">CAP-{String(i + 1).padStart(2, "0")}</span>
                  {s.label}
                  {s.behind && <span className="sx-tag mono">BEHIND</span>}
                </span>
              </button>
            ))}
        </div>
      </section>

      <section className="sx-section narrow">
        <Eyebrow>03 · RENDER</Eyebrow>
        {cur && (
          <div className="sx-render">
            <div className="sx-render-info">
              <span className="sx-label mono">STYLE</span>
              <h2 className="sx-h3">{cur.label}</h2>
              <p className="sx-dim">{cur.description}</p>
              {cur.behind && !behindOk && <p className="sx-warn">Behind-the-speaker needs macOS; here the big word is drawn in front.</p>}
            </div>
            <div className="sx-render-opts">
              {!!cur.variants.length && (
                <div className="sx-ctl">
                  <span className="sx-label mono">COLOURWAY</span>
                  <div className="sx-pills">
                    <button className={!variant ? "on" : ""} onClick={() => setVariant("")}>
                      Default
                    </button>
                    {cur.variants.map((v) => (
                      <button key={v} className={variant === v ? "on" : ""} onClick={() => setVariant(v)}>
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="sx-ctl">
                <span className="sx-label mono">HIGHLIGHTS</span>
                <div className="sx-pills">
                  {(
                    [
                      ["auto", "Smart"],
                      ["numbers", "Numbers"],
                      ["off", "Off"],
                    ] as const
                  ).map(([v, l]) => (
                    <button key={v} className={emphasis === v ? "on" : ""} onClick={() => setEmphasis(v)}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <label className="sx-field">
                <span className="sx-label mono">ALWAYS HIGHLIGHT</span>
                <input value={words} onChange={(e) => setWords(e.target.value)} placeholder="gold, $5,000" />
              </label>
              <button className="sx-btn primary wide" disabled={!video || !!running} onClick={go}>
                {running ? `Rendering… ${Math.round(running.progress * 100)}%` : video ? `Render with ${cur.label}` : "Choose a video first"}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="sx-section" id="cap-results">
        <Eyebrow>RENDERS</Eyebrow>
        {!jobs.length ? (
          <p className="sx-empty">Captioned videos appear here.</p>
        ) : (
          <div className="sx-index">
            {jobs.map((j) => (
              <div key={j.id} className={`sx-index-row ${j.status}`}>
                <span className="sx-tag mono">{j.style.toUpperCase()}</span>
                <span className="mono sx-ref">{j.id.toUpperCase()}</span>
                <span className="sx-index-name">{j.name}</span>
                {j.status === "running" ? (
                  <span className="sx-index-bar">
                    <span className="sx-bar">
                      <i style={{ width: `${Math.round(j.progress * 100)}%` }} />
                    </span>
                  </span>
                ) : j.status === "error" ? (
                  <span className="sx-error-inline" title={j.error}>
                    {j.error}
                  </span>
                ) : (
                  <span className="sx-index-actions">
                    <a className="sx-btn sm ghost" href={`/api/m/captions/out/${j.video}`} target="_blank" rel="noreferrer">
                      <Icon name="play" size={11} /> Play
                    </a>
                    <a className="sx-btn sm" href={`/api/m/captions/out/${j.video}?download`}>
                      <Icon name="download" size={13} /> Download
                    </a>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
