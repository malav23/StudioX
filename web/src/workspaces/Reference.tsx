import { useEffect, useState } from "react";
import { mod } from "../api";
import { Icon } from "../components/Icon";
import { setWorkspace } from "../components/Rail";
import { store, toast, useStore } from "../store";

type Depth = "quick" | "standard" | "deep";
interface CheckItem {
  name: string;
  weight: number;
  status: "pass" | "warn" | "fail" | "skip";
  score: number | null;
  summary: string;
}
interface Reference {
  id: string;
  source: string;
  depth: Depth;
  status: "running" | "ready" | "error";
  createdAt: string;
  error?: string;
  title?: string;
  platform?: string;
  duration?: number;
  shots?: number;
  words?: number;
  sheets?: string[];
  stats?: { cutsPerMin: number; wpm?: number; lufs?: number; aspect?: string; fps?: number };
  lastCheck?: { at: string; score: number; verdict: string; checks: CheckItem[]; fixes: string[]; notes: string[] };
}

const DEPTHS: { id: Depth; label: string; hint: string }[] = [
  { id: "quick", label: "Quick", hint: "fewer frames, smallest speech model" },
  { id: "standard", label: "Standard", hint: "the default" },
  { id: "deep", label: "Deep", hint: "every frame around every cut, for short videos" },
];

const SHEET_LABEL: Record<string, string> = { hook: "Hook · first 3 s", shots: "One frame per shot", transitions: "Around every cut", timeline: "Whole video", cover: "Cover", "most-replayed": "Most replayed" };
const sheetLabel = (s: string) => {
  const base = s.split("/").pop()!.replace(/\.jpe?g$/, "");
  const key = Object.keys(SHEET_LABEL).find((k) => base.startsWith(k));
  return key ? SHEET_LABEL[key] + (/-\d+$/.test(base) ? ` · ${base.split("-").pop()}` : "") : base;
};

export function ReferenceWorkspace() {
  const tick = useStore((s) => s.moduleTick);
  const jobs = useStore((s) => Object.values(s.jobs));
  const [refs, setRefs] = useState<Reference[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [source, setSource] = useState("");
  const [depth, setDepth] = useState<Depth>("standard");
  const [busy, setBusy] = useState<"add" | "check" | "notes" | null>(null);

  useEffect(() => {
    mod
      .get<Reference[]>("reference", "/list")
      .then((r) => {
        setRefs(r);
        setSel((cur) => (cur && r.some((x) => x.id === cur) ? cur : (r[0]?.id ?? null)));
      })
      .catch((e) => toast(e.message, "error"));
  }, [tick]);

  const ref = refs?.find((r) => r.id === sel) ?? null;
  const dissectJob = jobs.find((j) => j.kind === "reference" && j.status === "running");
  const checkJob = jobs.find((j) => j.kind === "check" && j.status === "running");

  const add = async () => {
    setBusy("add");
    try {
      const r = await mod.post<Reference>("reference", "/analyze", { source, depth });
      setSource("");
      setRefs((cur) => [r, ...(cur ?? [])]);
      setSel(r.id);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  const check = async () => {
    if (!ref) return;
    setBusy("check");
    try {
      await mod.post("reference", `/${ref.id}/check`);
      store.set((s) => ({ moduleTick: s.moduleTick + 1 }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  const toNotes = async () => {
    if (!ref) return;
    setBusy("notes");
    try {
      const { added } = await mod.post<{ added: number }>("reference", `/${ref.id}/notes`);
      toast(`Pinned ${added} fixes as notes. Ask Claude to work through them.`, "agent");
      setWorkspace("edit");
      store.set({ rightTab: "feedback", rightOpen: true, inspectorOpen: true });
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  const remove = async (id: string) => {
    try {
      await mod.del("reference", `/${id}`);
      store.set((s) => ({ moduleTick: s.moduleTick + 1 }));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div className="ws">
      <header className="ws-head">
        <div>
          <h1 className="ws-title">Reference</h1>
          <p className="ws-sub">Paste a video whose editing you want to match. Studiox measures every cut, its pace, type and sound, then scores your edit against it.</p>
        </div>
      </header>

      <form
        className="ref-input"
        onSubmit={(e) => {
          e.preventDefault();
          if (source.trim()) void add();
        }}
      >
        <Icon name="target" size={16} />
        <input className="ref-field" value={source} onChange={(e) => setSource(e.target.value)} placeholder="YouTube, TikTok, Reels or X link, or a file path" aria-label="Reference video link or file path" />
        <div className="seg" role="radiogroup" aria-label="Depth">
          {DEPTHS.map((d) => (
            <button type="button" key={d.id} className={depth === d.id ? "on" : ""} title={d.hint} onClick={() => setDepth(d.id)} role="radio" aria-checked={depth === d.id}>
              {d.label}
            </button>
          ))}
        </div>
        <button className="primary" disabled={!source.trim() || busy === "add"}>
          Dissect
        </button>
      </form>

      {refs && !refs.length ? (
        <div className="ws-empty">
          <h2>No references yet</h2>
          <p>Add the video you want your edit to feel like. A 40-second short takes about 3 minutes to measure. The first run also installs the analysis tools, which takes a few minutes more.</p>
          <ol className="ws-steps">
            <li>
              <b>Dissect</b> a reference: every cut in frames, words per minute, loudness, the hook frame by frame.
            </li>
            <li>
              <b>Edit</b> toward it, yourself or with Claude over MCP.
            </li>
            <li>
              <b>Score</b> your edit out of 100 and pin the fixes on your timeline as notes.
            </li>
          </ol>
        </div>
      ) : (
        <div className="ref-layout">
          <ul className="ref-list" aria-label="References">
            {refs?.map((r) => (
              <li key={r.id}>
                <button className={`ref-row ${sel === r.id ? "on" : ""}`} onClick={() => setSel(r.id)}>
                  <span className={`ref-dot ${r.status}`} />
                  <span className="ref-row-main">
                    <span className="ref-row-title">{r.title ?? shortSource(r.source)}</span>
                    <span className="ref-row-meta">
                      {r.status === "running" ? "Measuring…" : r.status === "error" ? "Failed" : `${r.platform} · ${r.duration?.toFixed(1)}s · ${r.shots} shots`}
                    </span>
                  </span>
                  {r.lastCheck && <span className="ref-row-score">{r.lastCheck.score}</span>}
                </button>
              </li>
            ))}
          </ul>

          <section className="ref-detail">
            {!ref ? null : ref.status === "running" ? (
              <div className="ref-running">
                <p className="ref-running-title">Measuring {shortSource(ref.source)}</p>
                <div className="bar">
                  <div style={{ width: `${Math.round((dissectJob?.progress ?? 0.02) * 100)}%` }} />
                </div>
                <p className="mono-note">{dissectJob?.detail ?? "starting"}</p>
              </div>
            ) : ref.status === "error" ? (
              <div className="ref-error">
                <p>
                  <b>Couldn't dissect this video.</b>
                </p>
                <pre>{ref.error}</pre>
                <button onClick={() => remove(ref.id)}>Remove</button>
              </div>
            ) : (
              <>
                <div className="ref-hero">
                  <div>
                    <h2 className="ref-title">{ref.title}</h2>
                    <p className="ref-source">{ref.source}</p>
                  </div>
                  <button className="ghost sm" onClick={() => remove(ref.id)} title="Remove this reference">
                    <Icon name="trash" size={14} />
                  </button>
                </div>
                <dl className="rstats">
                  <Stat k="Length" v={`${ref.duration?.toFixed(1)}s`} />
                  <Stat k="Shots" v={String(ref.shots ?? "–")} />
                  <Stat k="Cuts / min" v={String(ref.stats?.cutsPerMin ?? "–")} />
                  <Stat k="Words / min" v={ref.stats?.wpm ? String(ref.stats.wpm) : "–"} />
                  <Stat k="Loudness" v={ref.stats?.lufs != null ? `${ref.stats.lufs.toFixed(1)} LUFS` : "–"} />
                  <Stat k="Frame" v={`${ref.stats?.aspect ?? "–"}${ref.stats?.fps ? ` · ${ref.stats.fps} fps` : ""}`} />
                </dl>

                <div className="score-card">
                  {ref.lastCheck ? (
                    <>
                      <div className="score-num">
                        <span>{ref.lastCheck.score}</span>
                        <small>/100</small>
                      </div>
                      <div className="score-body">
                        <p className="score-verdict">{ref.lastCheck.verdict}</p>
                        <ul className="checks">
                          {ref.lastCheck.checks.map((c) => (
                            <li key={c.name} className={c.status}>
                              <span className="check-name">{c.name}</span>
                              <span className="check-bar">
                                <span style={{ width: `${Math.round((c.score ?? 0) * 100)}%` }} />
                              </span>
                              <span className="check-sum">{c.summary}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </>
                  ) : (
                    <div className="score-empty">
                      <p className="score-verdict">How close is your edit?</p>
                      <p className="ws-sub">Renders your current timeline and scores cuts, pace, brightness, motion, loudness and format against this reference.</p>
                    </div>
                  )}
                  <div className="score-actions">
                    <button className="primary" onClick={check} disabled={!!checkJob || busy === "check"}>
                      {checkJob ? `Scoring… ${Math.round(checkJob.progress * 100)}%` : ref.lastCheck ? "Score again" : "Score my edit"}
                    </button>
                    {!!ref.lastCheck?.fixes.length && (
                      <button onClick={toNotes} disabled={busy === "notes"}>
                        <Icon name="pin" size={14} />
                        Pin {Math.min(8, ref.lastCheck.fixes.length)} fixes as notes
                      </button>
                    )}
                  </div>
                  {!!ref.lastCheck?.fixes.length && (
                    <ol className="fixes">
                      {ref.lastCheck.fixes.slice(0, 8).map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ol>
                  )}
                </div>

                {!!ref.sheets?.length && (
                  <div className="sheets">
                    <h3 className="ws-h3">Frame sheets</h3>
                    {ref.sheets.map((s) => {
                      const src = `/api/m/reference/${ref.id}/file/${s.split("/").map(encodeURIComponent).join("/")}`;
                      return (
                        <figure key={s} className="sheet">
                          <figcaption>{sheetLabel(s)}</figcaption>
                          <a href={src} target="_blank" rel="noreferrer">
                            <img src={src} alt={sheetLabel(s)} loading="lazy" />
                          </a>
                        </figure>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rstat">
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

function shortSource(s: string) {
  try {
    const u = new URL(s);
    return u.hostname.replace(/^www\./, "") + u.pathname.slice(0, 24);
  } catch {
    return s.split("/").pop() ?? s;
  }
}
