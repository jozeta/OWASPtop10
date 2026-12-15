// Moving through the talk (R6): where N, Shift+N, the bar's buttons, the recap's Next lesson and Start talk land.
// Pure, no DOM: the agenda bar (agenda-bar.ts) reads the agenda and the lesson index and performs the move.
import type { Agenda, AgendaItem, IndexEntry, LessonIndex } from "./agenda-model.ts";
import { positionOf } from "./agenda-model.ts";

/** Open a lesson (`stage`: it has a guided stage; `resetFirst`: its reset-before), or end the talk on the Agenda page. */
export type Move =
  | { kind: "open"; id: string; title: string; href: string; stage: boolean; resetFirst: boolean }
  | { kind: "end"; href: "/agenda" };

/** "Lesson n of N": 1-based. Null unless the agenda is active and the lesson is one of its items. */
export function agendaPosition(a: Agenda, id: string): { position: number; total: number } | null {
  if (!a.active) return null;
  const i = positionOf(a, id);
  return i === -1 ? null : { position: i + 1, total: a.items.length };
}

/** The lesson's What (step 1), or its Demo (step 2) when the move comes from the stage and the lesson has one; in its first planned mode. */
export function lessonHref(item: AgendaItem, entry: IndexEntry, viaStage: boolean): string {
  const step = viaStage && entry.stage ? 2 : 1;
  const mode = item.modes[0] ?? entry.modes[0] ?? "vulnerable";
  return `/v/${encodeURIComponent(item.id)}?step=${step}&mode=${mode}`;
}

function openMove(item: AgendaItem, index: LessonIndex, viaStage: boolean): Move | null {
  const entry = index.get(item.id);
  if (!entry) return null;
  return { kind: "open", id: item.id, title: entry.title, href: lessonHref(item, entry, viaStage), stage: entry.stage, resetFirst: entry.resetBefore };
}

/**
 * The move from the current lesson: the next or previous item, the end of the talk past the last, nothing before the
 * first or when the current lesson isn't in an active agenda.
 */
export function agendaMove(a: Agenda, index: LessonIndex, currentId: string, delta: 1 | -1, fromStage: boolean): Move | null {
  const at = agendaPosition(a, currentId);
  if (at === null) return null;
  const to = at.position - 1 + delta;
  if (to < 0) return null;
  const item = a.items[to];
  if (!item) return { kind: "end", href: "/agenda" };
  return openMove(item, index, fromStage);
}

/** Start talk: the first lesson's What, in its first planned mode; `viaStage` (Present this chain): its Demo, for the stage. */
export function firstMove(a: Agenda, index: LessonIndex, viaStage = false): Move | null {
  const item = a.items[0];
  return item ? openMove(item, index, viaStage) : null;
}
