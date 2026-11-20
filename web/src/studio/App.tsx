import { useEffect, useState } from "react";
import { store, useStore } from "../store";
import { CaptionsPage } from "./Captions";
import { ClipsPage } from "./Clips";

export type Page = "clips" | "captions";
/** A video handed to Captions: server-side input reference, display name, and a URL to preview it. */
export interface CaptionInput {
  input: string;
  name: string;
  url: string;
}

export function setPage(p: Page, extra: Partial<{ captionInput: CaptionInput }> = {}) {
  window.dispatchEvent(new CustomEvent("studiox:page", { detail: { page: p, ...extra } }));
}

export function StudioApp() {
  const [page, setP] = useState<Page>(() => (location.hash === "#captions" ? "captions" : "clips"));
  const [captionInput, setCaptionInput] = useState<CaptionInput | null>(null);
  const toasts = useStore((s) => s.toasts);
  const running = useStore((s) => Object.values(s.jobs).filter((j) => j.status === "running"));
  const connected = useStore((s) => s.connected);

  useEffect(() => {
    const go = (e: Event) => {
      const d = (e as CustomEvent).detail;
      setP(d.page);
      if (d.captionInput) setCaptionInput(d.captionInput);
      history.replaceState(null, "", `#${d.page}`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    const hash = () => setP(location.hash === "#captions" ? "captions" : "clips");
    window.addEventListener("studiox:page", go);
    window.addEventListener("hashchange", hash);
    return () => {
      window.removeEventListener("studiox:page", go);
      window.removeEventListener("hashchange", hash);
    };
  }, []);

  return (
    <div className="sx">
      <header className="sx-top">
        <a className="sx-brand" href="#clips" onClick={(e) => (e.preventDefault(), setPage("clips"))}>
          <span className="sx-mark" aria-hidden>
            <i />
          </span>
          studiox
        </a>
        <nav className="sx-tabs" aria-label="Tools">
          <button className={page === "clips" ? "on" : ""} onClick={() => setPage("clips")} aria-current={page === "clips" ? "page" : undefined}>
            Clips
          </button>
          <button className={page === "captions" ? "on" : ""} onClick={() => setPage("captions")} aria-current={page === "captions" ? "page" : undefined}>
            Captions
          </button>
        </nav>
        <div className="sx-status">
          {running.length > 0 ? (
            <span className="sx-live">
              <span className="rec" /> {running[0].label}
              <span className="mono">{Math.round(running[0].progress * 100)}%</span>
            </span>
          ) : (
            <span className="sx-idle mono">{connected ? "READY" : "OFFLINE"}</span>
          )}
        </div>
      </header>

      <main className="sx-main">{page === "clips" ? <ClipsPage /> : <CaptionsPage preset={captionInput} onUsed={() => setCaptionInput(null)} />}</main>

      <footer className="sx-foot mono">
        <span>STUDIOX · LOCAL</span>
        <span>Clipping with yt-dlp + Whisper · Captions by subtle</span>
      </footer>

      <div className="sx-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`sx-toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Shared bits */
export function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="sx-eyebrow">
      <span />
      {children}
      <span />
    </p>
  );
}

export function fmt(t: number) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export const bump = () => store.set((s) => ({ moduleTick: s.moduleTick + 1 }));
