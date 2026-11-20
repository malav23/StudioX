import { store, useStore, type Job, type Workspace } from "../store";
import { Icon } from "./Icon";

/** Which job kinds belong to which workspace (lights that workspace's tally). */
const KINDS: Record<Workspace, Job["kind"][]> = {
  chat: [],
  edit: ["analyze", "export", "preview", "voice"],
  reference: ["reference", "check"],
  captions: ["captions"],
  clips: [],
};

const ITEMS: { id: Workspace; label: string; icon: string; soon?: boolean }[] = [
  { id: "chat", label: "Chat", icon: "message" },
  { id: "edit", label: "Edit", icon: "edit" },
  { id: "reference", label: "Reference", icon: "target" },
  { id: "captions", label: "Captions", icon: "captions" },
  { id: "clips", label: "Clips", icon: "clips", soon: true },
];

export function setWorkspace(w: Workspace) {
  store.set({ workspace: w });
  try {
    localStorage.setItem("studiox:workspace", w);
  } catch {
    /* private mode */
  }
}

/** The workspace rail. A red tally dot = that workspace has work running. */
export function Rail() {
  const ws = useStore((s) => s.workspace);
  const running = useStore((s) => Object.values(s.jobs).filter((j) => j.status === "running").map((j) => j.kind));
  const chatBusy = useStore((s) => s.chat.busy);

  return (
    <nav className="rail" aria-label="Workspaces">
      <div className="rail-brand" title="Studiox">
        <span className="rail-mark">S</span>
      </div>
      {ITEMS.map((it) => {
        const live = it.id === "chat" ? chatBusy : KINDS[it.id].some((k) => running.includes(k));
        return (
          <button
            key={it.id}
            className={`rail-item ${ws === it.id ? "on" : ""}`}
            aria-current={ws === it.id ? "page" : undefined}
            onClick={() => setWorkspace(it.id)}
            title={it.soon ? `${it.label} (in development)` : it.label}
          >
            <span className="rail-ico">
              <Icon name={it.icon} size={18} />
              {live && <span className="tally" aria-label="working" />}
            </span>
            <span className="rail-label">{it.label}</span>
            {it.soon && <span className="rail-soon">Soon</span>}
          </button>
        );
      })}
      <div className="rail-fill" />
      <button
        className="rail-item"
        title="Export the edit"
        onClick={() => {
          setWorkspace("edit");
          store.set({ rightTab: "output", rightOpen: true, inspectorOpen: true });
        }}
      >
        <span className="rail-ico">
          <Icon name="share" size={18} />
          {running.includes("export") && <span className="tally" />}
        </span>
        <span className="rail-label">Export</span>
      </button>
    </nav>
  );
}
