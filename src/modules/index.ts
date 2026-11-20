// Module host: the one place modules are registered. Add a module here and it gets
// /api/m/<id>/* routes, MCP tools, and an entry in /api/modules for the web UI.
import { resolve, sep } from "node:path";
import { ENGINES_DIR } from "../core/engines.js";
import type { ProjectStore } from "../core/project.js";
import { captionsModule } from "./captions/index.js";
import { referenceModule } from "./reference/index.js";
import { clipsModule } from "./clips/index.js";
import { moduleContext, ModuleError, type ModuleRequest, type ModuleResponse, type StudioModule } from "./types.js";

export const MODULES: StudioModule[] = [clipsModule, captionsModule, referenceModule];

export { ModuleError } from "./types.js";
export type { StudioModule, ToolDef } from "./types.js";

export function moduleManifest() {
  return MODULES.map((m) => ({ id: m.id, title: m.title, summary: m.summary, tools: (m.tools ?? []).map((t) => t.name) }));
}

export async function moduleDoctor() {
  const out: { module: string; name: string; ok: boolean; detail?: string; fix?: string }[] = [];
  for (const m of MODULES) for (const c of (await m.doctor?.()) ?? []) out.push({ module: m.id, ...c });
  return out;
}

/** Dispatch /api/m/<id>/<rest>. Returns undefined when no module claims the path. */
export async function routeModule(
  store: ProjectStore,
  emit: (msg: unknown) => void,
  path: string,
  req: Omit<ModuleRequest, "path">,
): Promise<ModuleResponse | undefined> {
  const m = /^\/api\/m\/(\w+)(\/.*)?$/.exec(path);
  if (!m) return undefined;
  const mod = MODULES.find((x) => x.id === m[1]);
  if (!mod?.route) throw new ModuleError(`unknown module ${m[1]}`, 404);
  const ctx = moduleContext(store, mod.id, emit);
  const res = await mod.route(ctx, { ...req, path: m[2] ?? "/" });
  if (res && "file" in res) {
    // Modules may only serve files from their data dir or the vendored engines.
    const file = resolve(res.file);
    const roots = [resolve(store.dataDir, "modules", mod.id), resolve(ENGINES_DIR)];
    if (!roots.some((r) => file.startsWith(r + sep))) throw new ModuleError("forbidden", 403);
    return { ...res, file };
  }
  return res;
}

export function moduleContextFor(store: ProjectStore, id: string, emit: (msg: unknown) => void = () => {}) {
  return moduleContext(store, id, emit);
}
