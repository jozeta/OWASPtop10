// The talk on a lesson page: "Lesson n of N", the planned modes, Previous and Next lesson (N, Shift+N), and the moves
// the stage and the Agenda page's Start talk make, with the automatic Reset before a `reset-before` lesson (R8). The
// agenda and the lesson index are read afresh for every move, so an edit in another tab counts. Texts only through
// textContent.
import type { Mode } from "../../packages/trace/src/types.ts";
import { positionOf, readAgenda, setActive, writeAgenda } from "./agenda-model.ts";
import type { Agenda, LessonIndex } from "./agenda-model.ts";
import { agendaMove, agendaPosition, firstMove } from "./agenda-nav.ts";
import type { Move } from "./agenda-nav.ts";
import { announce } from "./announce.ts";
import { talkChapter } from "./chain-talk.ts";
import { handOffStage } from "./guide-handoff.ts";
import { readLessonIndex } from "./lesson-index.ts";
import { ALREADY_RESETTING, resetVariant } from "./reset.ts";
import { viewerStorage } from "./shortcut-setting.ts";
import { noteLesson, startTalkClock } from "./talk-clock.ts";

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

/** A failed automatic Reset: Reset's own text, that the lesson stayed closed, and a link to open it anyway (R8). */
function setResetFailed(text: string, href: string): void {
  const said = `${text} The lesson didn't open.`;
  for (const el of document.querySelectorAll<HTMLElement>("[data-agenda-status], [data-stage-agenda]")) {
    const link = document.createElement("a");
    link.href = href;
    link.textContent = "Open it without a reset";
    el.replaceChildren(`${said} `, link);
    if (el.hasAttribute("data-stage-agenda")) el.hidden = false;
  }
  // Spoken too: on a phone's stage the bar's status may be the only place it shows.
  announce(said);
}

/** A move is waiting for its automatic Reset: another N or click only says so. */
let resetting = false;

/**
 * Leaves for the move's page; from the stage into a lesson with one, the stage opens there (the G handoff, R6). A
 * lesson with `reset-before` has its system reset first, without asking (R8); it opens only when the Reset is done.
 */
export async function performMove(move: Move, fromStage: boolean): Promise<void> {
  moving = true;
  let left = false;
  try {
    if (move.kind === "open" && move.resetFirst) {
      resetting = true;
      const label = readLessonIndex(document).get(move.id)?.targetLabel ?? "lab";
      const running = `Resetting the ${label} before “${move.title}”… the containers are restarting.`;
      setAgendaStatus(running);
      announce(running);
      const report = await resetVariant(move.id);
      if (report.outcome !== "done") {
        setResetFailed(report.text, move.href);
        return;
      }
    }
    if (move.kind === "open" && fromStage && move.stage) handOffStage();
    location.assign(move.href);
    left = true;
  } finally {
    resetting = false;
    // Stays set once the page is leaving (cleared on pageshow), so a press meanwhile sends nothing.
    if (!left) moving = false;
  }
}

/** A press while a move waits: during its Reset it says so; while the page leaves it does nothing. */
function alreadyMoving(): void {
  if (!resetting) return;
  setAgendaStatus(ALREADY_RESETTING);
  announce("Already resetting");
}

/**
 * N, Shift+N, the bar's buttons and the recap's Next lesson: true when it acted (a move, or one already under way).
 * `fromStage` defaults to whether the stage is open.
 */
export function moveLesson(delta: 1 | -1, fromStage = stageOpen()): boolean {
  const id = lessonSection()?.dataset["lesson"];
  if (id === undefined) return false;
  if (moving) {
    alreadyMoving();
    return true;
  }
  const { agenda, index } = load();
  const move = agendaMove(agenda, index, id, delta, fromStage);
  if (move === null) return false;
  void performMove(move, fromStage);
  return true;
}

/** The Agenda page's Start talk: marks the stored agenda started and opens its first lesson. */
export function startTalk(): void {
  if (moving) return alreadyMoving();
  const storage = viewerStorage();
  const { agenda, index, remembered } = load();
  if (!remembered) return setAgendaStatus(FORGETFUL_START);
  const move = firstMove(agenda, index);
  if (move === null) return setAgendaStatus("Add a lesson first: tick one under Lessons.");
  if (!writeAgenda(storage, setActive(agenda, true))) return setAgendaStatus(FORGETFUL_START);
  // The talk's clock starts only with a talk that did start (R14).
  startTalkClock(storage, Date.now());
  void performMove(move, false);
}

/**
 * A prepared talk's start (the Chains page's Present this chain, P-F9): everything Start talk does, for an agenda the
 * caller made. It writes `agenda` started (refused, with Start talk's text, when storage won't keep it), then calls
 * `afterWrite` (the chain marker goes after the agenda; a text it returns is said, in the status and out loud, and the
 * talk stops there: no clock, no reset, no move), starts the talk's clock, resets each lesson's system in
 * `resets` in order, and opens `first` from the stage (its Demo, with the stage through the G handoff), which resets
 * a `reset-before` lesson as any move does. A failed reset stops there with the agenda's failure text and a link
 * that opens `first` without it; a press meanwhile only says "Already resetting".
 */
export async function startPreparedTalk(agenda: Agenda, first: Move, resets: readonly string[], afterWrite: () => string | null): Promise<void> {
  if (moving) return alreadyMoving();
  const storage = viewerStorage();
  if (!writeAgenda(storage, setActive(agenda, true))) return setAgendaStatus(FORGETFUL_START);
  const problem = afterWrite();
  if (problem !== null) {
    // The talk is kept but not started (End talk's state; the clock was never started), so the text is true.
    writeAgenda(storage, setActive(agenda, false));
    setAgendaStatus(problem);
    announce(problem);
    return;
  }
  startTalkClock(storage, Date.now());
  moving = true;
  const index = readLessonIndex(document);
  try {
    for (const id of resets) {
      resetting = true;
      const label = index.get(id)?.targetLabel ?? "lab";
      const running = `Resetting the ${label} before “${agenda.name}”… the containers are restarting.`;
      setAgendaStatus(running);
      announce(running);
      const report = await resetVariant(id);
      if (report.outcome !== "done") {
        setResetFailed(report.text, first.href);
        moving = false;
        return;
      }
    }
  } finally {
    resetting = false;
  }
  moving = false;
  await performMove(first, true);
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
  if (!section || id === undefined) return;
  // R14: the lesson's clock starts at its page's first load, agenda or not.
  noteLesson(viewerStorage(), id, Date.now());
  if (!bar) return;
  const { agenda, index } = load();
  const at = agendaPosition(agenda, id);
  if (at === null) return;
  const item = agenda.items[positionOf(agenda, id)];
  if (!item) return;

  // A chain's talk (Task 3) counts chapters, and its next lesson is the next chapter.
  const chapter = talkChapter(id);
  const pos = bar.querySelector<HTMLElement>("[data-agenda-position]");
  if (pos) {
    // Two parts, so projector mode's narrow column can keep the count and drop the name (CSS).
    const count = document.createElement("span");
    count.className = "agenda-bar-count";
    count.textContent = chapter ? `Chapter ${chapter.n} of ${chapter.total}` : `Lesson ${at.position} of ${at.total}`;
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
    next.textContent = ahead?.kind === "open" ? (chapter ? "Next chapter" : "Next lesson") : "End of the talk";
    // The title is the button's description, not its label: the narrow column keeps "Next lesson" whole.
    next.removeAttribute("aria-describedby");
    document.getElementById("agenda-next-title")?.remove();
    if (ahead?.kind === "open") {
      const title = document.createElement("span");
      title.id = "agenda-next-title";
      title.hidden = true;
      title.textContent = `Next: ${ahead.title}`;
      next.after(title);
      next.setAttribute("aria-describedby", title.id);
    }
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
