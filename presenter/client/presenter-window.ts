// The presenter window (/presenter-window, R12 to R15): a second window on the laptop that follows the stage over the
// presenter channel. Every lesson text it shows is server-rendered, one hidden panel per state; this module only shows
// the panel the followed page's validated `state` names, writes the counts, the clock and the next lesson's title with
// textContent, and posts the three commands (next, back, replay) to that one page. A state naming another lesson
// reloads the window onto it (R13), so its text always comes from the server. A breach chain's chapter and breach
// panels are keyed per chain (P-F11): the window finds the talk's chain itself, from storage and the chain index.
import { readAgenda } from "./agenda-model.ts";
import { agendaMove, agendaPosition } from "./agenda-nav.ts";
import { announce } from "./announce.ts";
import { talkChapter } from "./chain-talk.ts";
import type { TalkChapter } from "./chain-talk.ts";
import { readLessonIndex } from "./lesson-index.ts";
import { PAGE_FORM } from "../shared/page-id.ts";
import { CHANNEL, STALE_MS, parseChannelMessage } from "./presenter-channel.ts";
import type { ChannelCommand, StateMessage } from "./presenter-channel.ts";
import { readShortcutsOn, viewerStorage } from "./shortcut-setting.ts";
import { elapsed, noteLesson, readClock, restartClock } from "./talk-clock.ts";
import type { TalkClock } from "./talk-clock.ts";

/** The page the window follows, kept across its own reload onto another lesson (R13). */
export const FOLLOW_KEY = "owasptop10.pw-follow";
const WINDOW_NAME = "owasptop10-presenter";
// No `noopener` here: it puts the popup in a browsing context group of its own, where its name is never found again,
// so each W opened another window. The opener reference is cut by hand instead, on both sides (R15).
const WINDOW_FEATURES = "popup,width=960,height=720";
const STEP_NAMES = ["What", "Demo", "Why", "Fix", "Recap"];

/** Opens, or brings back, the presenter window on a lesson, or waiting for one; no opener reference either way (R15). */
export function openPresenterWindow(lesson: string | null): void {
  const url = lesson === null ? "/presenter-window" : `/presenter-window?${new URLSearchParams({ lesson }).toString()}`;
  const w = window.open(url, WINDOW_NAME, WINDOW_FEATURES);
  if (!w) return;
  w.opener = null;
  w.focus();
}

/** W on a lesson page (F2: only there): the window on this lesson. */
export function openPresenterWindowFromLesson(): boolean {
  const id = document.querySelector<HTMLElement>("section.lesson[data-lesson]")?.dataset["lesson"];
  if (id === undefined) return false;
  openPresenterWindow(id);
  return true;
}

interface Parts {
  root: HTMLElement;
  connection: HTMLElement;
  position: HTMLElement | null;
  talk: HTMLElement | null;
  lesson: HTMLElement | null;
  restart: HTMLButtonElement | null;
  count: HTMLElement | null;
  next: HTMLButtonElement | null;
  back: HTMLButtonElement | null;
  replay: HTMLButtonElement | null;
  live: HTMLElement | null;
  waiting: HTMLElement | null;
  panels: Map<string, HTMLElement>;
}

let parts: Parts | null = null;
let channel: BroadcastChannel | null = null;
/** This window's lesson (null: waiting for one). */
let lessonId: string | null = null;
let followed: string | null = null;
let latest: StateMessage | null = null;
let seenAt = 0;
let staleTimer: number | undefined;
let shown = "";
let leaving = false;
/** The talk's chapter this window's lesson is (showAgenda reads it); null outside a chain's talk. */
let chapter: TalkChapter | null = null;
/** Storage that won't keep the clock (blocked, a private window): the clock runs in memory from the window's opening. */
let memoryClock: TalkClock | null = null;
/** When this window opened: "This lesson" counts from here until a lesson page has noted its start. */
let openedAt = Date.now();

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** The followed page's id after a reload: sessionStorage, else the URL's `follow` (so it works with no storage). */
function readFollow(): string | null {
  let id: string | null = null;
  try {
    id = session()?.getItem(FOLLOW_KEY) ?? null;
    session()?.removeItem(FOLLOW_KEY);
  } catch {
    id = null;
  }
  if (id === null || !PAGE_FORM.test(id)) id = new URLSearchParams(location.search).get("follow");
  return id !== null && PAGE_FORM.test(id) ? id : null;
}

function writeFollow(id: string): void {
  try {
    session()?.setItem(FOLLOW_KEY, id);
  } catch {
    // storage blocked: after the reload the window follows the next visible page
  }
}

function connected(now = Date.now()): boolean {
  return latest !== null && now - seenAt <= STALE_MS;
}

/** The panel a state names; "" for none (the waiting panel shows). */
function panelFor(state: StateMessage | null): string {
  if (state === null) return "";
  const stage = state.stage;
  if (stage === null) return `page-${state.step}`;
  if (stage.part === "attack") return `attack-${stage.index}`;
  if (stage.part === "chapter" || stage.part === "breach") return chapter ? `${stage.part}-${chapter.chain.id}` : "";
  return stage.part;
}

/** The stage's position as the count says it: the chain's slides are outside the lesson's steps (P-F8). */
function stagePlace(stage: NonNullable<StateMessage["stage"]>, sep: " / " | " of "): string {
  if (stage.part === "chapter") return chapter ? `Chapter ${chapter.n} of ${chapter.total}` : "The chapter";
  if (stage.part === "breach") return "The breach";
  return `Step ${stage.index + 1}${sep}${stage.total}`;
}

function setDisabled(b: HTMLButtonElement | null, off: boolean): void {
  if (!b) return;
  if (off) b.setAttribute("aria-disabled", "true");
  else b.removeAttribute("aria-disabled");
}

function caption(el: HTMLElement): string {
  return el.querySelector(".pw-caption")?.textContent?.trim() ?? "";
}

function render(): void {
  if (!parts) return;
  const p = parts;
  const now = Date.now();
  const live = connected(now);
  // Until the first state has had STALE_MS to arrive the window is still connecting. The status text is written only
  // when it changes, so the once-a-second tick doesn't replace the node a screen reader is watching.
  const connecting = !live && latest === null && now - openedAt <= STALE_MS;
  const connText = connecting ? "Connecting…" : !live ? "Not connected" : latest?.visible === false ? "Connected: the lesson page is in the background" : "Connected to the lesson page";
  if (p.connection.textContent !== connText) p.connection.textContent = connText;
  const connState = live ? "on" : "off";
  if (p.connection.dataset["state"] !== connState) p.connection.dataset["state"] = connState;
  const stage = live ? (latest?.stage ?? null) : null;
  const off = !live || stage === null || stage.busy;
  // As the stage's own bar: Back does nothing on the first slide (the chapter's, else the intro), Reset and replay
  // nothing on the intro, the chapter or the breach. Next does nothing on the breach, the talk's last slide.
  setDisabled(p.next, off || stage?.part === "breach");
  const index = stage?.index ?? 0;
  const first = index === -2 || (index === -1 && !(chapter !== null && p.panels.has(`chapter-${chapter.chain.id}`)));
  setDisabled(p.back, off || first);
  setDisabled(p.replay, off || index < 0 || stage?.part === "breach");

  let id = panelFor(latest);
  if (!p.panels.has(id)) id = "";
  for (const [key, el] of p.panels) el.hidden = key !== id;
  if (p.waiting) p.waiting.hidden = id !== "";
  if (p.count) {
    const state = latest;
    p.count.textContent = state === null ? "" : state.stage !== null ? stagePlace(state.stage, " / ") : `Lesson page: ${STEP_NAMES[state.step - 1] ?? ""}`;
  }
  if (id !== shown) {
    shown = id;
    const el = p.panels.get(id);
    if (el && latest && p.live) {
      const where = latest.stage !== null ? `${stagePlace(latest.stage, " of ")}.` : `Lesson page, step ${latest.step} of ${STEP_NAMES.length}.`;
      const text = `${where} ${caption(el)}`;
      p.live.textContent = "";
      window.setTimeout(() => {
        if (p.live) p.live.textContent = text;
      }, 30);
    }
  }
}

function clock(): TalkClock {
  return memoryClock ?? readClock(viewerStorage());
}

function tick(): void {
  if (!parts) return;
  const now = Date.now();
  const c = clock();
  if (parts.talk) parts.talk.textContent = c.talk === null ? "—" : elapsed(now - c.talk);
  // "This lesson": since this lesson's page first opened (or the window, before that page says so).
  const since = c.lesson !== null && (lessonId === null || c.lessonId === lessonId) ? c.lesson : openedAt;
  if (parts.lesson) parts.lesson.textContent = elapsed(now - since);
  render();
}

/** The talk's position and the next lesson's title, from the agenda and the index (texts only). */
function showAgenda(): void {
  if (!parts || lessonId === null) return;
  const index = readLessonIndex(document);
  const { agenda } = readAgenda(viewerStorage(), index);
  const at = agendaPosition(agenda, lessonId);
  if (parts.position) {
    parts.position.textContent = at === null ? "" : `Lesson ${at.position} of ${at.total}${agenda.name !== "" ? ` · ${agenda.name}` : ""}`;
    parts.position.hidden = at === null;
  }
  chapter = talkChapter(lessonId);
  if (parts.position && chapter) parts.position.textContent = `Chapter ${chapter.n} of ${chapter.total} · ${chapter.chain.title}`;
  const move = agendaMove(agenda, index, lessonId, 1, false);
  const text = move === null ? "—" : move.kind === "end" ? "End of the talk" : move.title;
  // In a chain the next lesson is the next chapter; on its last chapter the recap's next is the breach slide (P-F12).
  const last = chapter !== null && chapter.n === chapter.total && parts.panels.has(`breach-${chapter.chain.id}`);
  for (const el of document.querySelectorAll<HTMLElement>("[data-pw-next-lesson]")) {
    const panel = el.closest("[data-pw-panel]")?.getAttribute("data-pw-panel") ?? "";
    const recap = panel === "summary";
    const label = el.parentElement?.querySelector<HTMLElement>(".pw-next-label");
    // The breach panel's next is the talk's end, never a lesson.
    if (label) label.textContent = (recap && last) || panel.startsWith("breach-") ? "Next:" : chapter !== null && move?.kind === "open" ? "Next chapter:" : "Next lesson:";
    el.textContent = recap && last ? "The breach" : text;
  }
  render();
}

function onState(state: StateMessage): void {
  const now = Date.now();
  if (state.page !== followed) {
    // Another page: taken only when it is in view and the followed one is gone, hidden or stale (F15).
    if (!state.visible) return;
    if (followed !== null && latest !== null && latest.visible && now - seenAt <= STALE_MS) return;
    // Just opened with a page to follow (the reload onto its lesson): wait for that page, so two visible pages can't
    // swap the window back and forth; another page only once it has been quiet for STALE_MS.
    if (followed !== null && latest === null && now - openedAt <= STALE_MS) return;
  }
  // A lesson this window doesn't know is ignored (R13).
  if (state.lesson !== lessonId && !readLessonIndex(document).has(state.lesson)) return;
  followed = state.page;
  latest = state;
  seenAt = now;
  // "Not connected" as soon as this state goes stale, not at the next tick.
  window.clearTimeout(staleTimer);
  staleTimer = window.setTimeout(render, STALE_MS + 20);
  if (state.lesson !== lessonId) {
    if (leaving) return;
    leaving = true;
    writeFollow(state.page);
    location.replace(`/presenter-window?${new URLSearchParams({ lesson: state.lesson, follow: state.page }).toString()}`);
    return;
  }
  render();
}

function onMessage(e: MessageEvent): void {
  const message = parseChannelMessage(e.data);
  if (message?.type === "state") onState(message);
}

function send(command: ChannelCommand, button: HTMLButtonElement | null): boolean {
  if (!channel || followed === null || button?.getAttribute("aria-disabled") === "true") return false;
  channel.postMessage({ v: 1, type: "command", to: followed, command });
  return true;
}

/** Reset and replay asks first, on the lesson page (owner decision O2): the window says where. */
function replay(button: HTMLButtonElement | null): void {
  if (send("replay", button)) announce("Confirm the reset on the lesson page.");
}

function inField(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
}

/** ← → always, Space and Shift+R with the single-key switch on (F2: taken here, so main.ts's keys skip them). */
function onKey(e: KeyboardEvent): void {
  if (!parts || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || inField(e.target)) return;
  let command: ChannelCommand | null = null;
  if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !e.shiftKey) command = e.key === "ArrowRight" ? "next" : "back";
  else if (readShortcutsOn(viewerStorage())) {
    if (e.key === " " && !e.shiftKey) {
      // On a focused button Space is its own click.
      if (e.target instanceof Element && e.target.closest("button, a[href]")) return;
      command = "next";
    } else if (e.key === "R" && e.shiftKey) command = "replay";
  }
  if (command === null) return;
  e.preventDefault();
  if (command === "replay") replay(parts.replay);
  else send(command, command === "next" ? parts.next : parts.back);
}

function connect(): void {
  if (channel || typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener("message", onMessage);
  channel.postMessage({ v: 1, type: "hello" });
}

export function initPresenterWindow(): void {
  const root = document.querySelector<HTMLElement>("section[data-presenter-window]");
  const connection = root?.querySelector<HTMLElement>("[data-pw-connection]");
  if (!root || !connection) return;
  // The channel is the only link to the lesson page (R15): no reference back to whoever opened this window.
  window.opener = null;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const panels = new Map<string, HTMLElement>();
  for (const el of root.querySelectorAll<HTMLElement>("article[data-pw-panel]")) panels.set(el.dataset["pwPanel"] ?? "", el);
  parts = {
    root,
    connection,
    position: q("[data-pw-position]"),
    talk: q("[data-pw-talk]"),
    lesson: q("[data-pw-lesson-time]"),
    restart: q("button[data-pw-restart]"),
    count: q("[data-pw-count]"),
    next: q("button[data-pw-next]"),
    back: q("button[data-pw-back]"),
    replay: q("button[data-pw-replay]"),
    live: q("[data-pw-live]"),
    waiting: q("[data-pw-waiting]"),
    panels,
  };
  const p = parts;
  lessonId = root.dataset["pwLesson"] ?? null;
  followed = readFollow();
  openedAt = Date.now();
  if (lessonId !== null) {
    // The lesson's clock, if no lesson page has started it; a browser that won't keep it gets one in memory.
    const now = Date.now();
    noteLesson(viewerStorage(), lessonId, now);
    if (readClock(viewerStorage()).lessonId !== lessonId) memoryClock = { talk: now, lesson: now, lessonId };
  }
  p.next?.addEventListener("click", () => send("next", p.next));
  p.back?.addEventListener("click", () => send("back", p.back));
  p.replay?.addEventListener("click", () => replay(p.replay));
  p.restart?.addEventListener("click", () => {
    const now = Date.now();
    if (memoryClock) memoryClock = { talk: now, lesson: now, lessonId };
    else restartClock(viewerStorage(), now, lessonId);
    tick();
    announce("The clock restarted.");
  });
  document.addEventListener("keydown", onKey);
  showAgenda();
  // An agenda edited in another window: the position and the next lesson follow.
  window.addEventListener("storage", showAgenda);
  tick();
  window.setInterval(tick, 1000);
  connect();
  window.addEventListener("pagehide", () => {
    channel?.close();
    channel = null;
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) connect();
  });
}
