// The talk agenda: a planned run of lessons. Pure, no DOM: storage, strict import, export and the edits.
// The agenda lives in localStorage as a per-viewer convenience, so every storage access is in a try and
// every caller works (in memory) when storage throws. Messages are plain strings; pages set them with textContent.
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";

export const AGENDA_KEY = "owasptop10.agenda";
export const AGENDA_FORMAT = "the-broken-lab/agenda";
export const AGENDA_VERSION = 1;
export const AGENDA_MAX_ITEMS = 40;
export const AGENDA_NAME_MAX = 80;
export const AGENDA_FILE_MAX = 16_384;

const ID_MAX = 64;

export interface IndexEntry {
  id: string;
  title: string;
  category: string;
  categoryName: string;
  /** Every other lab's category that lists the lesson (`A01-2025`, `API7-2023`), in lab order; `[]` when none. */
  places: string[];
  target: string;
  targetLabel: string;
  modes: Mode[];
  stage: boolean;
  resetBefore: boolean;
}
export type LessonIndex = ReadonlyMap<string, IndexEntry>;

/** The values the grouping toggle stored before it held lab ids. */
const LEGACY_GROUPING: ReadonlyMap<string, string> = new Map([
  ["2021", "owasp-top10-2021"],
  ["2025", "owasp-top10-2025"],
]);

/**
 * The Agenda page's grouping from its stored value (a per-viewer convenience): a lab id on the page is itself, the old
 * edition values `"2021"` and `"2025"` are their labs' ids when those are on the page, anything else is the first lab.
 */
export function groupingFrom(stored: string | null, labIds: readonly string[]): string {
  if (stored !== null) {
    if (labIds.includes(stored)) return stored;
    const legacy = LEGACY_GROUPING.get(stored);
    if (legacy !== undefined && labIds.includes(legacy)) return legacy;
  }
  return labIds[0] ?? "";
}

export interface AgendaItem {
  id: string;
  modes: Mode[];
}
export interface Agenda {
  name: string;
  items: AgendaItem[];
  active: boolean;
}

export type ParseResult = { ok: true; agenda: Agenda } | { ok: false; error: string };

export function emptyAgenda(): Agenda {
  return { name: "", items: [], active: false };
}

const NAME_ERROR = `The talk's name is at most ${AGENDA_NAME_MAX} characters, on one line.`;
const NOT_AGENDA = "That file isn't an agenda from The Broken Lab.";
const COUNT_ERROR = `An agenda lists 1 to ${AGENDA_MAX_ITEMS} lessons.`;
const CONTROL = /\p{Cc}/u;

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isMode = (v: unknown): v is Mode => typeof v === "string" && (MODES as readonly string[]).includes(v);
const shown = (s: string): string => (s.length > ID_MAX ? `${s.slice(0, ID_MAX)}…` : s);
const ownKeys = (o: Record<string, unknown>): string[] => Object.keys(o);

/** Modes of one item, in the lesson's own order; a string is the reason it was refused. */
function checkModes(raw: unknown, entry: IndexEntry, lenient = false): Mode[] | string {
  if (raw === undefined) return [...entry.modes];
  if (!Array.isArray(raw) || raw.length === 0) return "modes can't be empty.";
  const seen = new Set<Mode>();
  for (const m of raw) {
    // Storage (lenient) keeps what is still valid; a file refuses at the first problem.
    if (lenient && (!isMode(m) || !entry.modes.includes(m))) continue;
    if (typeof m !== "string") return "a mode isn't text.";
    if (!isMode(m)) return `"${shown(m)}" isn't a mode.`;
    if (!entry.modes.includes(m)) return `"${m}" isn't a mode of "${entry.id}".`;
    if (seen.has(m)) {
      if (lenient) continue;
      return `"${m}" is listed twice.`;
    }
    seen.add(m);
  }
  if (lenient && seen.size === 0) return "no mode is left.";
  return entry.modes.filter((m) => seen.has(m));
}

type ItemsResult = { items: AgendaItem[]; dropped: string[] } | { error: string };

/** Strict (a file): the first problem refuses everything. Lenient (storage): unknown ids, repeated ids and lessons with no valid mode are dropped and named, bad modes of the rest are dropped. */
function checkItems(list: unknown[], index: LessonIndex, lenient: boolean): ItemsResult {
  const items: AgendaItem[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of list.entries()) {
    const at = `Lesson ${i + 1}: `;
    if (!isPlain(raw)) return { error: `${at}it isn't an object.` };
    for (const k of ownKeys(raw)) if (k !== "id" && k !== "modes") return { error: `"${shown(k)}" isn't part of an agenda file.` };
    const id = raw["id"];
    if (typeof id !== "string") return { error: `${at}it has no id.` };
    const entry = index.get(id);
    if (!entry) {
      if (lenient) {
        dropped.push(shown(id));
        continue;
      }
      return { error: `${at}"${shown(id)}" isn't a lesson in this lab.` };
    }
    if (seen.has(id)) {
      if (lenient) {
        dropped.push(id);
        continue;
      }
      return { error: `${at}"${id}" is listed twice.` };
    }
    const modes = checkModes(raw["modes"], entry, lenient);
    if (typeof modes === "string") {
      if (lenient) {
        dropped.push(id);
        continue;
      }
      return { error: at + modes };
    }
    seen.add(id);
    items.push({ id, modes });
  }
  return { items, dropped };
}

const validName = (v: unknown): v is string => typeof v === "string" && v.length <= AGENDA_NAME_MAX && !CONTROL.test(v);

type Checked = { ok: true; agenda: Agenda; dropped: string[] } | { ok: false; error: string };

/** One checker for the file (`lenient` false: `{format, version, name, lessons}`) and storage (`{v, name, items, active}`). */
function checkAgenda(raw: unknown, index: LessonIndex, lenient: boolean): Checked {
  if (!isPlain(raw)) return { ok: false, error: lenient ? "not an agenda" : NOT_AGENDA };
  if (lenient) {
    if (raw["v"] !== AGENDA_VERSION || !validName(raw["name"]) || typeof raw["active"] !== "boolean" || !Array.isArray(raw["items"]) || raw["items"].length > AGENDA_MAX_ITEMS) {
      return { ok: false, error: "not an agenda" };
    }
  } else {
    if (raw["format"] !== AGENDA_FORMAT || raw["version"] !== AGENDA_VERSION) return { ok: false, error: NOT_AGENDA };
    for (const k of ownKeys(raw)) if (!["format", "version", "name", "lessons"].includes(k)) return { ok: false, error: `"${shown(k)}" isn't part of an agenda file.` };
    if (!validName(raw["name"])) return { ok: false, error: NAME_ERROR };
    const lessons = raw["lessons"];
    if (!Array.isArray(lessons) || lessons.length < 1 || lessons.length > AGENDA_MAX_ITEMS) return { ok: false, error: COUNT_ERROR };
  }
  const list = (lenient ? raw["items"] : raw["lessons"]) as unknown[];
  const r = checkItems(list, index, lenient);
  if ("error" in r) return { ok: false, error: r.error };
  return { ok: true, agenda: { name: raw["name"] as string, items: r.items, active: lenient ? (raw["active"] as boolean) : false }, dropped: r.dropped };
}

export function parseAgendaFile(text: string, index: LessonIndex): ParseResult {
  if (new TextEncoder().encode(text).length > AGENDA_FILE_MAX) return { ok: false, error: "That file is larger than 16 KB." };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file isn't an agenda: it isn't JSON." };
  }
  const r = checkAgenda(raw, index, false);
  return r.ok ? { ok: true, agenda: r.agenda } : r;
}

export function agendaFile(a: Agenda): string {
  const file = {
    format: AGENDA_FORMAT,
    version: AGENDA_VERSION,
    name: a.name,
    lessons: a.items.map((it) => ({ id: it.id, modes: [...it.modes] })),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export function agendaFileName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");
  return `agenda-${slug === "" ? "talk" : slug}.json`;
}

export function readAgenda(storage: Storage | null, index: LessonIndex): { agenda: Agenda; dropped: string[]; remembered: boolean } {
  const none = (remembered: boolean) => ({ agenda: emptyAgenda(), dropped: [] as string[], remembered });
  if (!storage) return none(false);
  let text: string | null;
  try {
    text = storage.getItem(AGENDA_KEY);
  } catch {
    return none(false);
  }
  if (text === null) return none(true);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return none(true);
  }
  const r = checkAgenda(raw, index, true);
  return r.ok ? { agenda: r.agenda, dropped: r.dropped, remembered: true } : none(true);
}

export function writeAgenda(storage: Storage | null, a: Agenda): boolean {
  if (!storage) return false;
  try {
    storage.setItem(AGENDA_KEY, JSON.stringify({ v: AGENDA_VERSION, name: a.name, items: a.items, active: a.active }));
    return true;
  } catch {
    return false;
  }
}

export function addLesson(a: Agenda, entry: IndexEntry): Agenda {
  if (a.items.length >= AGENDA_MAX_ITEMS || positionOf(a, entry.id) !== -1) return a;
  return { ...a, items: [...a.items, { id: entry.id, modes: [...entry.modes] }] };
}

export function removeAt(a: Agenda, i: number): Agenda {
  if (!Number.isInteger(i) || i < 0 || i >= a.items.length) return a;
  return { ...a, items: a.items.filter((_, at) => at !== i) };
}

export function moveItem(a: Agenda, i: number, delta: -1 | 1): Agenda {
  const to = i + delta;
  if (!Number.isInteger(i) || i < 0 || i >= a.items.length || to < 0 || to >= a.items.length) return a;
  const items = [...a.items];
  const [item] = items.splice(i, 1);
  if (!item) return a;
  items.splice(to, 0, item);
  return { ...a, items };
}

export function toggleMode(a: Agenda, i: number, mode: Mode, entry: IndexEntry): Agenda {
  const item = a.items[i];
  if (!item || item.id !== entry.id || !entry.modes.includes(mode)) return a;
  const on = new Set(item.modes);
  if (on.has(mode)) {
    if (on.size === 1) return a;
    on.delete(mode);
  } else {
    on.add(mode);
  }
  const modes = entry.modes.filter((m) => on.has(m));
  return { ...a, items: a.items.map((it, at) => (at === i ? { id: it.id, modes } : it)) };
}

export function rename(a: Agenda, name: string): Agenda {
  const clean = name.replace(/\p{Cc}/gu, "").trim().slice(0, AGENDA_NAME_MAX).trimEnd();
  return clean === a.name ? a : { ...a, name: clean };
}

export function setActive(a: Agenda, on: boolean): Agenda {
  return a.active === on ? a : { ...a, active: on };
}

export function positionOf(a: Agenda, id: string): number {
  return a.items.findIndex((it) => it.id === id);
}
