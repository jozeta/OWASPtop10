// The talk on a lesson page: "Lesson n of N", the planned modes, Previous and Next lesson (N, Shift+N), and the moves
// the stage and the Agenda page's Start talk make. The agenda and the lesson index are read afresh for every move, so
// an edit in another tab counts. Texts only through textContent.
import type { Mode } from "../../packages/trace/src/types.ts";
import { positionOf, readAgenda, setActive, writeAgenda } from "./agenda-model.ts";
import type { Agenda, LessonIndex } from "./agenda-model.ts";
import { agendaMove, agendaPosition, firstMove } from "./agenda-nav.ts";
import type { Move } from "./agenda-nav.ts";
import { handOffStage } from "./guide-handoff.ts";
import { readLessonIndex } from "./lesson-index.ts";
import { viewerStorage } from "./shortcut-setting.ts";

const MODE_LABELS: Record<Mode, string> = { vulnerable: "Vulnerable", naive: "Naive fix", fixed: "Fixed" };

/** Start talk can't work without storage: every lesson page reads the agenda from it for N and Next lesson. */
export const FORGETFUL_START =
  "The talk can't start: this browser won't remember the agenda, and each lesson page reads it for N and Next lesson. Allow this site to keep data (not a private window), or open the lessons from the list.";

/** A move is under way (the page is leaving): a second N or click sends nothing. */
let moving = false;

/** The lesson page's own section (F1): the presenter window's page has none. */
function lessonSection(): HTMLElement | null {
  return document.querySelector<HTMLElement>("section.lesson[data-lesson]");
}

function stageOpen(): boolean {
  return document.documentElement.hasAttribute("data-stage");
}

function load(): { agenda: Agenda; index: LessonIndex; remembered: boolean } {
  const index = readLessonIndex(document);
  const r = readAgenda(viewerStorage(), index);
  return { agenda: r.agenda, index, remembered: r.remembered };
}

/** Where this lesson is in the started talk, and where Next goes; null outside a lesson page or the talk. */
export function agendaInfo(): { position: number; total: number; name: string; next: Move | null } | null {
  const id = lessonSection()?.dataset["lesson"];
  if (id === undefined) return null;
  const { agenda, index } = load();
  const at = agendaPosition(agenda, id);
  if (at === null) return null;
  return { ...at, name: agenda.name, next: agendaMove(agenda, index, id, 1, false) };
}

/** Every agenda status on the page: the lesson page's bar, the stage bar's position, the Agenda page. */
export function setAgendaStatus(text: string): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-agenda-status], [data-stage-agenda]")) {
    el.textContent = text;
    if (text !== "" && el.hasAttribute("data-stage-agenda")) el.hidden = false;
  }
}

/** Leaves for the move's page; from the stage into a lesson with one, the stage opens there (the G handoff, R6). */
export async function performMove(move: Move, fromStage: boolean): Promise<void> {
  moving = true;
  if (move.kind === "open" && fromStage && move.stage) handOffStage();
  location.assign(move.href);
}

/**
 * N, Shift+N, the bar's buttons and the recap's Next lesson: true when it acted (a move, or one already under way).
 * `fromStage` defaults to whether the stage is open.
 */
export function moveLesson(delta: 1 | -1, fromStage = stageOpen()): boolean {
  const id = lessonSection()?.dataset["lesson"];
  if (id === undefined) return false;
  if (moving) return true;
  const { agenda, index } = load();
  const move = agendaMove(agenda, index, id, delta, fromStage);
  if (move === null) return false;
  void performMove(move, fromStage);
  return true;
}

/** The Agenda page's Start talk: marks the stored agenda started and opens its first lesson. */
export function startTalk(): void {
  if (moving) return;
  const storage = viewerStorage();
  const { agenda, index, remembered } = load();
  if (!remembered) return setAgendaStatus(FORGETFUL_START);
  const move = firstMove(agenda, index);
  if (move === null) return setAgendaStatus("Add a lesson first: tick one under Lessons.");
  if (!writeAgenda(storage, setActive(agenda, true))) return setAgendaStatus(FORGETFUL_START);
  void performMove(move, false);
}

function setDisabled(b: HTMLElement, off: boolean): void {
  if (off) b.setAttribute("aria-disabled", "true");
  else b.removeAttribute("aria-disabled");
}

export function initAgendaBar(): void {
  // Back from the next lesson (the browser's page cache): this page may move again.
  window.addEventListener("pageshow", () => {
    moving = false;
  });
  const section = lessonSection();
  const bar = document.querySelector<HTMLElement>("[data-agenda-bar]");
  const id = section?.dataset["lesson"];
  if (!section || !bar || id === undefined) return;
  const { agenda, index } = load();
  const at = agendaPosition(agenda, id);
  if (at === null) return;
  const item = agenda.items[positionOf(agenda, id)];
  if (!item) return;

  const pos = bar.querySelector<HTMLElement>("[data-agenda-position]");
  if (pos) {
    // Two parts, so projector mode's narrow column can keep the count and drop the name (CSS).
    const count = document.createElement("span");
    count.className = "agenda-bar-count";
    count.textContent = `Lesson ${at.position} of ${at.total}`;
    const name = document.createElement("span");
    name.className = "agenda-bar-name";
    name.textContent = agenda.name !== "" ? ` · ${agenda.name}` : "";
    pos.replaceChildren(count, name);
  }
  const modes = bar.querySelector<HTMLElement>("[data-agenda-modes]");
  if (modes) modes.textContent = `Modes: ${item.modes.map((m) => MODE_LABELS[m]).join(" · ")}`;
  // R5: the plan, not a lock. Unplanned modes stay usable, muted.
  for (const a of document.querySelectorAll<HTMLElement>("[data-switch] a[data-mode]")) {
    a.toggleAttribute("data-unplanned", !item.modes.includes(a.dataset["mode"] as Mode));
  }
  const prev = bar.querySelector<HTMLButtonElement>("button[data-agenda-prev]");
  const next = bar.querySelector<HTMLButtonElement>("button[data-agenda-next]");
  const ahead = agendaMove(agenda, index, id, 1, false);
  if (next) {
    next.textContent = ahead?.kind === "open" ? `Next: ${ahead.title}` : "End of the talk";
    next.addEventListener("click", () => moveLesson(1, false));
  }
  if (prev) {
    setDisabled(prev, at.position === 1);
    prev.addEventListener("click", () => {
      if (prev.getAttribute("aria-disabled") !== "true") moveLesson(-1, false);
    });
  }
  bar.hidden = false;
  for (const key of document.querySelectorAll<HTMLElement>("[data-agenda-key]")) key.hidden = false;
}
