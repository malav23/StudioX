# Studiox architecture

Studiox is a local-first video studio: one editor, one project format, one agent surface (MCP), and a set of
**modules** that each add a capability (Reference, Captions, and next Clipping). Everything runs on the user's machine.

## Sources

| Part | Origin | How we use it |
|---|---|---|
| App shell, editor, project store, render, MCP | fork of `0xpratzyy/cutroom` @ 9666661 (MIT) | **Forked.** We own this code and change it freely (UI, branding, module host). |
| `engines/subtle` | `0xpratzyy/subtle` @ 7fe4a34 (MIT; Remotion renderer under the Remotion License) | **Vendored, unmodified.** Called as a subprocess. |
| `engines/dissect` | `0xpratzyy/dissect` @ 66993ef (MIT) | **Vendored, unmodified.** Called as a subprocess. |

Rule: never edit `engines/*` in place. Integrations talk to engines through their **file contracts**
(`words.json`, `captions.json`, the dissection folder, `check --json`), so an upstream update is a re-copy, not a merge.

## Why cutroom is the base

- It already has the things every module needs: a project store with undo/redo shared by user, agent and CLI;
  a job system that streams progress to the UI over WebSocket; a feedback system (notes pinned to time/frame
  regions) that an agent can work through; and a coarse, validated MCP tool surface.
- Its preview and export share the same math (`core/shared/*`), so what you see is what renders.
- subtle and dissect are batch CLIs with no editor of their own, so they fit naturally behind it as engines.

## Layers

```
web/ (React, Vite)            workspaces: Edit · Reference · Captions · Clips(next) · Export
   │  REST + WebSocket (127.0.0.1 only)
src/server/server.ts          core routes, then delegates /api/m/<module>/* to the module host
src/modules/                  module host + modules (reference, captions, …)
   │  ModuleContext: store, jobs, engines, broadcast
src/core/                     project store, ops, timeline, render (ffmpeg), transcription, jobs
src/core/engines.ts           runs vendored Python engines through `uv run` (inline deps), cancellable, progress from stderr
engines/                      subtle, dissect (unmodified)
```

### Chat agent (`src/agent/chat.ts`)

Chat is the home screen. The in-app agent and an external agent (Claude Code over MCP) use **the same tools**:
`buildMcpServer({ embedded: true })` builds the MCP server in-process and the agent connects to it over an
in-memory transport, so every editor and module tool is available with no second implementation. Embedded mode
drops the four tools that only make sense externally (`create_project`, `open_project`, `open_editor`, `wait_for_feedback`).

- Model `claude-opus-5-5` (override with `STUDIOX_MODEL`), adaptive thinking with summarized display, effort `medium`,
  automatic prompt caching, server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`).
- Manual streaming loop: text, thinking and tool steps stream to the UI over the existing WebSocket (`{type:"chat"}`).
  Tools in one turn run in parallel; every result goes back in one message. Images from tools (contact sheets,
  previews) are saved and shown inline. Stop aborts the stream and closes any open tool calls so history stays valid.
- Conversation is saved per project in `.cutroom/chat/thread.json`.
- Credentials: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or an `ant auth login` profile. Without them, chat
  explains how to connect, and the rest of the studio works as before.

### Module contract (`src/modules/types.ts`)

A module is a plain object:

- `id`, `title`, `summary`
- `route(ctx, req)`: handles `/api/m/<id>/*`. Return `undefined` to fall through.
- `tools(ctx)`: MCP tools the agent gets (same handlers as the UI, so agent and user see the same state).
- `doctor()`: what the module needs installed, with fix commands.

Modules keep their state in the project's data dir (`.cutroom/modules/<id>/`), never in `cutroom.json`, so
the timeline schema stays stable and a module can be added or removed without a migration.

Long work always goes through `jobs.run(kind, label, fn)`: the UI gets progress for free and the agent sees the same job.

## Modules today

### Reference (dissect)
1. `POST /api/m/reference/analyze {source, depth}` → job runs `dissect.py`, stores the folder under
   `.cutroom/modules/reference/<refId>/`, indexes `facts`, `measured.md`, `data/timeline.json`, frame sheets.
2. UI shows the reference beside your edit: shot count, pace (cuts/min), hook frames, palette, loudness.
3. `POST /api/m/reference/check {refId}` → renders a draft of the current timeline, runs `dissect.py check --json`,
   returns the 0–100 score and the fixes in frames.
4. `POST /api/m/reference/fixes-to-notes` → turns each fix into a feedback note on the timeline. The agent
   loop that already exists (`wait_for_feedback` → edit → resolve) then fixes them. This closes the loop:
   **reference → edit → score → notes → agent edits → score again.**

### Captions (subtle)
1. `GET /api/m/captions/styles` → reads `engines/subtle/styles/*.json` (35 styles with variants and groups).
2. `POST /api/m/captions/render {style, emphasis, placement, …}` → exports the timeline without burned-in
   captions, writes subtle's `words.json` from the **timeline** transcript (no second transcription; cut words
   are already gone), runs `subtle.py --words`, and drops `<name>.captioned.mp4` into exports.
3. cutroom's own canvas captions stay as the fast, licence-free default. subtle's Remotion renderer is the
   "Pro captions" finishing pass. **Licence:** Remotion is free for individuals and companies of up to 3 people;
   larger companies need a Remotion Company License. Check before shipping it commercially.

## Next: Clipping (the core expansion)

Clipping turns one long recording into many shorts. It needs one thing the base lacks: **more than one
timeline per project.** The plan:

1. **Sequences.** Add `project.sequences: { id, name, clips, overlays, zooms, captions, … }[]` with the current
   top-level timeline as the default sequence. `ProjectStore.edit(ops, { sequence })` targets one. Ops, plan and
   render already take a timeline-shaped object, so most code is reused by passing the sequence instead of the project.
2. **Clip finder module.** Scores windows of the transcript (hook strength, self-contained thought, pace, energy from
   the waveform, laughter/pauses), proposes N candidates with reasons, and creates each as a sequence
   (`9:16`, reframed with `set_focus`, captions on). The agent can rank and rewrite hooks over MCP.
3. **Batch export** through the job queue, then optional subtle pass and dissect `check` against a reference per clip.

Other modules that fit the same contract: B-roll search, music bed (subtle's `beats.py` already finds the beat grid),
thumbnails (frame sheets + hook text), and publishing.

## Risks and decisions

- **Python engines** need `uv`; first runs download models (Whisper, about 0.5–1.6 GB). `doctor` reports it.
- **subtle's "behind the speaker" styles and placement need macOS** (Apple Vision). On other platforms they degrade to front captions.
- **Remotion licence** (see above).
- **Data dir name** stays `.cutroom/` and `cutroom.json` for now so existing projects and the upstream tests keep working; rename behind a migration later.
