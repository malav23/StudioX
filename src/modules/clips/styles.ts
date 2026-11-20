// How clips are edited. Two independent choices:
//   pacing   – how hard the cut is (fillers, pauses, punch-ins)
//   captions – which subtle caption style is burned in (or none)
// A "look" is a named pairing of the two plus a grade and sound, shown as one visual card.
import type { Op } from "../../core/shared/ops.js";

export type PacingId = "fast" | "natural" | "relaxed";

export const PACING: { id: PacingId; name: string; detail: string; ops: Op[] }[] = [
  {
    id: "fast",
    name: "Fast",
    detail: "Every pause and filler gone, punch-ins to hide the cuts",
    ops: [{ op: "remove_fillers" }, { op: "remove_silences", minDuration: 0.3, keep: 0.08 }, { op: "jump_cut_zoom", scale: 1.15 }],
  },
  {
    id: "natural",
    name: "Natural",
    detail: "Ums and dead air gone, the speaker's rhythm kept",
    ops: [{ op: "remove_fillers" }, { op: "remove_silences", minDuration: 0.55, keep: 0.15 }],
  },
  {
    id: "relaxed",
    name: "Relaxed",
    detail: "Only long pauses trimmed; room to breathe",
    ops: [{ op: "remove_fillers" }, { op: "remove_silences", minDuration: 0.9, keep: 0.3 }],
  },
];

export interface Look {
  id: string;
  name: string;
  /** One line: who it's for. */
  forWhat: string;
  pacing: PacingId;
  /** subtle style name, or null for no captions. */
  captions: string | null;
  finish: Op[];
}

export const LOOKS: Look[] = [
  { id: "punchy", name: "Punchy", forWhat: "Hot takes and tips", pacing: "fast", captions: "punch", finish: [{ op: "set_look", lut: "vivid", intensity: 0.5 }, { op: "set_audio", preset: "crisp" }] },
  { id: "clean", name: "Clean", forWhat: "Founders and explainers", pacing: "natural", captions: "glide", finish: [{ op: "set_look", lut: "clean", intensity: 0.5 }, { op: "set_audio", preset: "clean" }] },
  { id: "podcast", name: "Podcast", forWhat: "Interviews and conversations", pacing: "relaxed", captions: "karaoke", finish: [{ op: "set_look", lut: "warm", intensity: 0.45 }, { op: "set_audio", preset: "podcast" }] },
  { id: "bold", name: "Bold", forWhat: "Listicles and numbers", pacing: "fast", captions: "highlighter", finish: [{ op: "set_look", lut: "vivid", intensity: 0.4 }, { op: "set_audio", preset: "crisp" }] },
  { id: "story", name: "Story", forWhat: "Narratives and essays", pacing: "natural", captions: "cinema", finish: [{ op: "set_look", lut: "film", intensity: 0.55 }, { op: "set_audio", preset: "clean" }] },
  { id: "news", name: "Newsroom", forWhat: "Updates and commentary", pacing: "natural", captions: "newsroom", finish: [{ op: "set_audio", preset: "broadcast" }] },
  { id: "plain", name: "No captions", forWhat: "Just the cut, reframed", pacing: "natural", captions: null, finish: [] },
];

/** Editor operations for one clip. Captions are added afterwards by subtle, never by the editor. */
export function editOps(o: { pacing: PacingId; look: Look; aspect: "9:16" | "1:1" | "16:9"; hook: string | null }): Op[] {
  const pacing = PACING.find((p) => p.id === o.pacing) ?? PACING[1];
  return [
    { op: "set_settings", aspect: o.aspect },
    ...pacing.ops,
    { op: "set_captions", enabled: false },
    ...(o.hook ? [{ op: "set_hook" as const, text: o.hook, preset: "headline" as const }] : []),
    ...o.look.finish,
  ];
}
