// The module contract. A module adds one capability (Reference, Captions, Clipping, …) to Studiox:
// HTTP routes under /api/m/<id>/*, MCP tools for agents, and a workspace in the web UI.
// Modules keep their own state under <project>/.cutroom/modules/<id>/, never inside cutroom.json.
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import type { ProjectStore } from "../core/project.js";

export class ModuleError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface ModuleRequest {
  method: string;
  /** Path after /api/m/<id>, e.g. "/analyze". */
  path: string;
  query: URLSearchParams;
  body<T = any>(): Promise<T>;
  /** Stream the raw request body to a file (uploads). Returns bytes written. */
  saveTo(file: string): Promise<number>;
}

export type ModuleResponse =
  | { json: unknown; status?: number }
  /** Serve a file from disk (must be inside the module's data dir; the host checks). */
  /** download: true = save with the file's own name; a string = save under that name. */
  | { file: string; download?: boolean | string };

export interface ModuleContext {
  store: ProjectStore;
  /** Push a message to every open editor tab ({ type: "module", module, event, data }). */
  emit(event: string, data?: unknown): void;
  /** <project>/.cutroom/modules/<id>, created on first use. */
  dataDir(): Promise<string>;
}

export interface ToolDef {
  name: string;
  description: string;
  /** zod raw shape */
  input: Record<string, unknown>;
  readOnly?: boolean;
  run(ctx: ModuleContext, args: any, progress: (p: number, msg?: string) => void): Promise<string | { text: string; images?: { data: string; mimeType: string }[] }>;
}

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail?: string;
  fix?: string;
}

export interface StudioModule {
  id: string;
  title: string;
  summary: string;
  route?(ctx: ModuleContext, req: ModuleRequest): Promise<ModuleResponse | undefined>;
  tools?: ToolDef[];
  doctor?(): Promise<DoctorCheck[]>;
}

export function moduleContext(store: ProjectStore, id: string, emit: (msg: unknown) => void): ModuleContext {
  return {
    store,
    emit: (event, data) => emit({ type: "module", module: id, event, data }),
    async dataDir() {
      const dir = join(store.dataDir, "modules", id);
      await mkdir(dir, { recursive: true });
      return dir;
    },
  };
}
