import { useEffect, useMemo, useRef, useState } from "react";
import { mod } from "../api";
import { Icon } from "../components/Icon";
import { toast, useStore } from "../store";
import { bump, type CaptionInput } from "./App";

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
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "speech", label: "Talking head" },
  { id: "behind", label: "Behind speaker" },
  { id: "music", label: "Music" },
];
const inFilter = (s: Style, f: Filter) => (f === "all" ? true : f === "behind" ? s.behind : f === "music" ? s.group === "music" : s.group === "speech" && !s.behind);

export function CaptionsPage({ preset, onUsed }: { preset: CaptionInput | null; onUsed: () => void }) {
  const tick = useStore((s) => s.moduleTick);
  const [styles, setStyles] = useState<Style[]>([]);
  const [behindOk, setBehindOk] = useState(true);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [clips, setClips] = useState<CaptionInput[]>([]);
  const [video, setVideo] = useState<CaptionInput | null>(null);
  const [filter, setFilter] = useState<Filter>("speech");
  const [pick, setPick] = useState("glide");
  const [variant, setVariant] = useState("");
  const [emphasis, setEmphasis] = useState<"auto" | "numbers" | "off">("auto");
  const [words, setWords] = useState("");
  const [uploading, setUploading] = useState(0);
  const [drag, setDrag] = useState(false);
  const [viewJob, setViewJob] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
      setViewJob(null);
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
  const shownJob = jobs.find((j) => j.id === viewJob && j.status === "done");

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
      setViewJob(null);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setUploading(0);
    }
  };

  const go = async () => {
    if (!video) return;
    try {
      const j = await mod.post<Job>("captions", "/jobs", { input: video.input, name: video.name, style: variant ? `${pick}:${variant}` : pick, emphasis, emphasisWords: words });
      bump();
      setViewJob(j.id);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div className="sx-work">
      <aside className="sx-side" aria-label="Renders">
        <button
          className={`sx-new ${!viewJob ? "on" : ""}`}
          onClick={() => {
            setViewJob(null);
            setVideo(null);
          }}
        >
          <Icon name="plus" size={15} />
          New captions
        </button>
        <p className="sx-side-label mono">RENDERS</p>
        {!jobs.length && <p className="sx-side-empty">Captioned videos will be listed here.</p>}
        <ul className="sx-hist">
          {jobs.map((j) => (
            <li key={j.id}>
              <button className={`sx-hist-item ${viewJob === j.id ? "on" : ""}`} onClick={() => setViewJob(j.id)}>
                <span className="sx-hist-thumb">{j.preview ? <img src={`/api/m/captions/out/${j.preview}`} alt="" /> : <Icon name="captions" size={14} />}</span>
                <span className="sx-hist-main">
                  <span className="sx-hist-title">{j.name}</span>
                  <span className="sx-hist-meta mono">
                    {j.status === "running" ? (
                      <>
                        <span className="rec" /> {Math.round(j.progress * 100)}%
                      </>
                    ) : j.status === "error" ? (
                      <span className="sx-bad">FAILED</span>
                    ) : (
                      j.style.toUpperCase()
                    )}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <main className="sx-canvas">
        <div className="sx-studio">
          {/* stage: the video */}
          <section className="sx-stage" aria-label="Video">
            {shownJob ? (
              <div className="sx-stage-frame">
                <video key={shownJob.id} src={`/api/m/captions/out/${shownJob.video}`} controls autoPlay playsInline />
                <div className="sx-stage-bar">
                  <span className="mono sx-dim">{shownJob.style.toUpperCase()}</span>
                  <a className="sx-btn sm" href={`/api/m/captions/out/${shownJob.video}?download`}>
                    <Icon name="download" size={13} /> Download
                  </a>
                </div>
              </div>
            ) : viewJob && jobs.find((j) => j.id === viewJob)?.status === "running" ? (
              <div className="sx-stage-frame wait">
                <span className="sx-spin" />
                <span className="mono">STYLING CAPTIONS · {Math.round((running?.progress ?? 0) * 100)}%</span>
              </div>
            ) : viewJob && jobs.find((j) => j.id === viewJob)?.status === "error" ? (
              <div className="sx-stage-frame wait">
                <span className="mono sx-bad">FAILED</span>
                <span className="sx-dim">{jobs.find((j) => j.id === viewJob)?.error}</span>
              </div>
            ) : video ? (
              <div className="sx-stage-frame">
                <video src={video.url} muted playsInline controls />
                <div className="sx-stage-bar">
                  <span className="sx-stage-name">{video.name}</span>
                  <button className="sx-btn sm ghost" onClick={() => setVideo(null)}>
                    Change
                  </button>
                </div>
              </div>
            ) : (
              <div className="sx-stage-pick">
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
                      <Icon name="upload" size={22} />
                      <b>Drop a video</b>
                      <span className="sx-dim">or click to choose · MP4, MOV, WebM</span>
                    </>
                  )}
                </button>
                <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
                {!!clips.length && (
                  <>
                    <p className="sx-side-label mono">OR USE ONE OF YOUR CLIPS</p>
                    <div className="sx-cliprow">
                      {clips.slice(0, 10).map((c) => (
                        <button key={c.input} className="sx-mini" onClick={() => setVideo(c)} title={c.name}>
                          <img src={c.url.replace(/clip(\.captioned)?\.mp4$/, "thumb.jpg")} alt="" />
                          <span>{c.name}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </section>

          {/* panel: style + options */}
          <section className="sx-panel" aria-label="Caption style">
            <div className="sx-panel-head">
              <h2>Caption style</h2>
              <div className="sx-seg small">
                {FILTERS.map((f) => (
                  <button key={f.id} className={filter === f.id ? "on" : ""} onClick={() => setFilter(f.id)}>
                    {f.label} <span className="mono">{counts[f.id] ?? 0}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="sx-stylegrid" role="radiogroup" aria-label="Caption style">
              {styles
                .filter((s) => inFilter(s, filter))
                .map((s) => (
                  <button
                    key={s.name}
                    role="radio"
                    aria-checked={pick === s.name}
                    className={`sx-styleopt ${pick === s.name ? "on" : ""}`}
                    onClick={() => {
                      setPick(s.name);
                      setVariant("");
                    }}
                    title={s.description}
                  >
                    <span className="sx-styleopt-img">{s.still ? <img src={s.still} alt="" loading="lazy" /> : <span className="mono">{s.label}</span>}</span>
                    <span className="sx-styleopt-name">{s.label}</span>
                  </button>
                ))}
            </div>

            {cur && (
              <div className="sx-panel-foot">
                <p className="sx-panel-desc">
                  <b>{cur.label}.</b> {cur.description}
                </p>
                {cur.behind && !behindOk && <p className="sx-warn">Behind-the-speaker needs macOS; here the big word is drawn in front.</p>}
                <div className="sx-opts">
                  {!!cur.variants.length && (
                    <label>
                      <span className="mono sx-dim">COLOURWAY</span>
                      <select value={variant} onChange={(e) => setVariant(e.target.value)}>
                        <option value="">Default</option>
                        {cur.variants.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    <span className="mono sx-dim">HIGHLIGHTS</span>
                    <select value={emphasis} onChange={(e) => setEmphasis(e.target.value as typeof emphasis)}>
                      <option value="auto">Smart</option>
                      <option value="numbers">Numbers only</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                  <label className="grow">
                    <span className="mono sx-dim">ALWAYS HIGHLIGHT</span>
                    <input value={words} onChange={(e) => setWords(e.target.value)} placeholder="gold, $5,000" />
                  </label>
                </div>
                <button className="sx-btn primary wide" disabled={!video || !!running} onClick={go}>
                  {running ? `Rendering… ${Math.round(running.progress * 100)}%` : video ? `Render with ${cur.label}` : "Add a video first"}
                </button>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
