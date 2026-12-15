// The presenter channel's protocol (R12): a lesson page and the presenter window talk over one same-origin
// BroadcastChannel. The stage is the source of truth: a page posts its position (`state`: lesson id, page step,
// mode and the stage's index and part, never any lesson text), the window asks for one (`hello`) and sends one of
// three commands to one page (`command`, `to` that page's id). Pure, so it is unit-tested in Node:
// parseChannelMessage takes only a plain object with exactly its type's keys and bounded values, anything else
// is null, and nothing read from the channel is ever inserted as HTML.
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import { PAGE_FORM } from "../shared/page-id.ts";

export const CHANNEL = "owasptop10.presenter";
/** A visible lesson page posts its state this often, besides once on every change. */
export const STATE_EVERY_MS = 2000;
/** The window counts a page gone ("Not connected") when its newest state is older than this. */
export const STALE_MS = 6000;
/** The most steps a stage counts: its attack's steps plus the fix and the recap. */
export const MAX_STAGE_STEPS = 64;
/** The fewest: one attack step, the fix and the recap (F3). */
const MIN_STAGE_STEPS = 3;

export type StagePart = "chapter" | "intro" | "attack" | "fix" | "summary" | "breach";
export type StageStatus = "todo" | "running" | "done" | "failed" | "none";
export type ChannelCommand = "next" | "back" | "replay";

export interface StageInfo {
  /**
   * -1 the intro, then the attack's steps, `total - 2` the fix, `total - 1` the recap; in a breach chain (P-F10) -2 the
   * chapter slide and `total` the breach slide (`total` stays the lesson's own count).
   */
  index: number;
  total: number;
  part: StagePart;
  /** The shown attack step's status; "none" off the attack. */
  status: StageStatus;
  /** A step is running (Next and Back do nothing meanwhile). */
  busy: boolean;
}

export interface StateMessage {
  v: 1;
  type: "state";
  page: string;
  visible: boolean;
  lesson: string;
  step: number;
  mode: Mode;
  stage: StageInfo | null;
  at: number;
}
export interface CommandMessage {
  v: 1;
  type: "command";
  to: string;
  command: ChannelCommand;
}
export interface HelloMessage {
  v: 1;
  type: "hello";
}
export type ChannelMessage = StateMessage | CommandMessage | HelloMessage;

const LESSON_FORM = /^[a-z0-9-]{1,64}$/;
const PARTS: readonly string[] = ["chapter", "intro", "attack", "fix", "summary", "breach"];
const STATUSES: readonly string[] = ["todo", "running", "done", "failed", "none"];
const COMMANDS: readonly string[] = ["next", "back", "replay"];
const STATE_KEYS = ["v", "type", "page", "visible", "lesson", "step", "mode", "stage", "at"];
const COMMAND_KEYS = ["v", "type", "to", "command"];
const HELLO_KEYS = ["v", "type"];
const STAGE_KEYS = ["index", "total", "part", "status", "busy"];

type Plain = Record<string, unknown>;

/** A plain object (its prototype Object.prototype) whose own keys are exactly `keys`, in any order. */
function exactly(data: unknown, keys: readonly string[]): data is Plain {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
  if (Object.getPrototypeOf(data) !== Object.prototype) return false;
  const own = Reflect.ownKeys(data);
  return own.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(data, k));
}

const intIn = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const pageId = (v: unknown): v is string => typeof v === "string" && PAGE_FORM.test(v);

/** The part a stage's index is in. */
export function partAt(index: number, total: number): StagePart {
  if (index === -2) return "chapter";
  if (index === -1) return "intro";
  if (index === total) return "breach";
  if (index === total - 2) return "fix";
  if (index === total - 1) return "summary";
  return "attack";
}

function stageInfo(data: unknown): StageInfo | null {
  if (!exactly(data, STAGE_KEYS)) return null;
  const { index, total, part, status, busy } = data;
  if (!intIn(total, MIN_STAGE_STEPS, MAX_STAGE_STEPS) || !intIn(index, -2, total)) return null;
  if (typeof part !== "string" || !PARTS.includes(part) || part !== partAt(index, total)) return null;
  if (typeof status !== "string" || !STATUSES.includes(status) || typeof busy !== "boolean") return null;
  return { index, total, part: part as StagePart, status: status as StageStatus, busy };
}

/** The message `data` is, or null when it is anything but exactly one of the three shapes. */
export function parseChannelMessage(data: unknown): ChannelMessage | null {
  if (typeof data !== "object" || data === null || Object.getPrototypeOf(data) !== Object.prototype) return null;
  const type = (data as Plain)["type"];
  if ((data as Plain)["v"] !== 1) return null;
  if (type === "hello") return exactly(data, HELLO_KEYS) ? { v: 1, type: "hello" } : null;
  if (type === "command") {
    if (!exactly(data, COMMAND_KEYS)) return null;
    const { to, command } = data;
    if (!pageId(to) || typeof command !== "string" || !COMMANDS.includes(command)) return null;
    return { v: 1, type: "command", to, command: command as ChannelCommand };
  }
  if (type === "state") {
    if (!exactly(data, STATE_KEYS)) return null;
    const { page, visible, lesson, step, mode, at } = data;
    if (!pageId(page) || typeof visible !== "boolean") return null;
    if (typeof lesson !== "string" || !LESSON_FORM.test(lesson) || !intIn(step, 1, 5)) return null;
    if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) return null;
    if (typeof at !== "number" || !Number.isFinite(at) || at < 0) return null;
    const stage = data["stage"] === null ? null : stageInfo(data["stage"]);
    if (data["stage"] !== null && stage === null) return null;
    return { v: 1, type: "state", page, visible, lesson, step, mode: mode as Mode, stage, at };
  }
  return null;
}
