// Edit styles: templates applied to every clip. Each is a list of the editor's own operations,
// so a style is just data; add one here and it appears in the app.
import type { Op } from "../../core/shared/ops.js";

export interface EditStyle {
  id: string;
  name: string;
  /** One line, what you'll see. */
  look: string;
  /** Mono tags on the card: pace / captions / extras. */
  tags: string[];
  ops(o: { hook: string | null; aspect: "9:16" | "1:1" | "16:9" }): Op[];
}

export const EDIT_STYLES: EditStyle[] = [
  {
    id: "punchy",
    name: "Punchy",
    look: "Tight cuts, a punch-in on every other cut, bold pop-in captions and a hook title.",
    tags: ["fast", "pop captions", "zooms", "hook"],
    ops: ({ hook, aspect }) => [
      { op: "set_settings", aspect },
      { op: "remove_fillers" },
      { op: "remove_silences", minDuration: 0.3, keep: 0.08 },
      { op: "jump_cut_zoom", scale: 1.18 },
      { op: "set_captions", enabled: true, preset: "pop", uppercase: true, maxWords: 3 },
      ...(hook ? [{ op: "set_hook" as const, text: hook, preset: "headline" as const }] : []),
      { op: "set_look", lut: "vivid", intensity: 0.6 },
      { op: "set_audio", preset: "crisp" },
    ],
  },
  {
    id: "clean",
    name: "Clean",
    look: "Natural pacing with the ums and dead air gone, quiet sentence captions.",
    tags: ["natural", "clean captions"],
    ops: ({ aspect }) => [
      { op: "set_settings", aspect },
      { op: "remove_fillers" },
      { op: "remove_silences", minDuration: 0.55, keep: 0.15 },
      { op: "set_captions", enabled: true, preset: "clean" },
      { op: "set_look", lut: "clean", intensity: 0.5 },
      { op: "set_audio", preset: "clean" },
    ],
  },
  {
    id: "podcast",
    name: "Podcast",
    look: "Room to breathe, karaoke captions that light up word by word, warm broadcast sound.",
    tags: ["relaxed", "karaoke", "warm"],
    ops: ({ hook, aspect }) => [
      { op: "set_settings", aspect },
      { op: "remove_fillers" },
      { op: "remove_silences", minDuration: 0.8, keep: 0.25 },
      { op: "set_captions", enabled: true, preset: "karaoke" },
      ...(hook ? [{ op: "set_hook" as const, text: hook, preset: "minimal" as const }] : []),
      { op: "set_look", lut: "warm", intensity: 0.5 },
      { op: "set_audio", preset: "podcast" },
    ],
  },
  {
    id: "story",
    name: "Story",
    look: "Words appear as they're spoken over a filmic grade. For explainers and narratives.",
    tags: ["steady", "reveal", "film grade"],
    ops: ({ hook, aspect }) => [
      { op: "set_settings", aspect },
      { op: "remove_fillers" },
      { op: "remove_silences", minDuration: 0.6, keep: 0.2 },
      { op: "set_captions", enabled: true, preset: "reveal" },
      ...(hook ? [{ op: "set_hook" as const, text: hook, preset: "outline" as const }] : []),
      { op: "set_look", lut: "film", intensity: 0.55 },
      { op: "set_audio", preset: "clean" },
    ],
  },
  {
    id: "raw",
    name: "Raw",
    look: "Just the cut, reframed. No captions, no grade. Add captions later.",
    tags: ["untouched"],
    ops: ({ aspect }) => [{ op: "set_settings", aspect }],
  },
];
