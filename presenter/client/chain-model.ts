// Breach chains in the browser: the chain marker, which chain a talk is, and what Present this chain writes and
// resets. Pure, no DOM. A chain started as a talk is the active agenda (agenda-model.ts, unchanged, v: 1) plus this
// separate marker, `localStorage["owasptop10.chain"] = {"v":1,"id"}`; the marker counts only while the active agenda's
// lessons are that chain's, in order, so an edited agenda or another talk never shows a chain's slides. Every storage
// access is in a try: storage may throw (blocked) or forget.
import { AGENDA_NAME_MAX } from "./agenda-model.ts";
import type { Agenda, LessonIndex } from "./agenda-model.ts";

export const CHAIN_KEY = "owasptop10.chain";
export const CHAIN_VERSION = 1;
/** content/chains.ts's CHAIN_ID and CHAPTERS_MAX: the server renders only such chains. */
const CHAIN_ID = /^[a-z][a-z0-9-]{2,40}$/;
const LESSON_ID = /^[a-z0-9-]{1,64}$/;
const CHAPTERS_MAX = 6;
/** A stored marker is two short fields: anything longer is not one. */
const STORED_MAX = 128;

/** One chain as the hidden chain index lists it: `lessons[n - 1]` is chapter n's lesson. */
export interface ChainEntry {
  id: string;
  title: string;
  lessons: string[];
}

/** The chain marker's id, or null when there is none or it isn't one. */
export function readChain(storage: Storage | null): string | null {
  let text: string | null = null;
  try {
    text = storage?.getItem(CHAIN_KEY) ?? null;
  } catch {
    return null;
  }
  if (text === null || text.length > STORED_MAX) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).length !== 2 || o["v"] !== CHAIN_VERSION) return null;
  const id = o["id"];
  return typeof id === "string" && CHAIN_ID.test(id) ? id : null;
}

/** Sets the marker; false when storage refused it (or the id isn't a chain id). */
export function writeChain(storage: Storage | null, id: string): boolean {
  if (!storage || !CHAIN_ID.test(id)) return false;
  try {
    storage.setItem(CHAIN_KEY, JSON.stringify({ v: CHAIN_VERSION, id }));
    return true;
  } catch {
    return false;
  }
}

/** Drops the marker: every edit of the agenda and End talk. */
export function clearChain(storage: Storage | null): void {
  try {
    storage?.removeItem(CHAIN_KEY);
  } catch {
    // storage blocked: nothing was remembered either
  }
}

const sameLessons = (a: Agenda, c: ChainEntry): boolean => a.items.length === c.lessons.length && a.items.every((it, i) => it.id === c.lessons[i]);

/** The chain the talk is: the marker's chain, while the agenda is active and holds exactly its lessons in order. */
export function chainFor(a: Agenda, chains: readonly ChainEntry[], marker: string | null): ChainEntry | null {
  if (marker === null || !a.active) return null;
  const c = chains.find((x) => x.id === marker);
  return c !== undefined && sameLessons(a, c) ? c : null;
}

/** The chapter a lesson is in the talk's chain (1-based), or null outside one. */
export function chapterAt(a: Agenda, chains: readonly ChainEntry[], marker: string | null, lessonId: string): { chain: ChainEntry; n: number; total: number } | null {
  const chain = chainFor(a, chains, marker);
  const i = chain === null ? -1 : chain.lessons.indexOf(lessonId);
  return chain === null || i === -1 ? null : { chain, n: i + 1, total: chain.lessons.length };
}

/** The talk Present this chain writes: the chain's title, every lesson once in Vulnerable, started. Null if a lesson can't. */
export function chainAgenda(c: ChainEntry, index: LessonIndex): Agenda | null {
  const items: Agenda["items"] = [];
  for (const id of c.lessons) {
    if (!index.get(id)?.modes.includes("vulnerable")) return null;
    items.push({ id, modes: ["vulnerable"] });
  }
  return { name: c.title.slice(0, AGENDA_NAME_MAX), items, active: true };
}

/**
 * True when writing `next` would lose a talk: the stored one has lessons and they (or their modes) differ, or it has a
 * name of its own that `next` would replace.
 */
export function replacesTalk(current: Agenda, next: Agenda): boolean {
  if (current.items.length === 0) return false;
  if (current.items.length !== next.items.length) return true;
  if (current.name !== "" && current.name !== next.name) return true;
  return current.items.some((it, i) => {
    const n = next.items[i];
    return n === undefined || it.id !== n.id || it.modes.length !== n.modes.length || it.modes.some((m, j) => m !== n.modes[j]);
  });
}

/**
 * The resets before chapter 1 (S-3, P-F9): each of the chain's targets once, by its first lesson in chapter order, as
 * lesson ids for resetVariant. A target whose first lesson is `reset-before` is left out: that lesson resets it anyway
 * when it opens, and no earlier chapter touched it.
 */
export function chainResets(c: ChainEntry, index: LessonIndex): string[] {
  const seen = new Set<string>();
  const resets: string[] = [];
  for (const id of c.lessons) {
    const e = index.get(id);
    if (!e || seen.has(e.target)) continue;
    seen.add(e.target);
    if (!e.resetBefore) resets.push(id);
  }
  return resets;
}

/** One chain of the hidden index, as its attributes read (strings or missing). */
export interface ChainRow {
  id: string | undefined;
  title: string | undefined;
  chapters: Array<{ n: string | undefined; lesson: string | undefined }>;
}

/** The index's chains: a chain with a bad id, a repeated id, chapters not 1..N, a bad or repeated lesson is dropped. */
export function chainEntries(rows: readonly ChainRow[]): ChainEntry[] {
  const out: ChainEntry[] = [];
  for (const r of rows) {
    const id = r.id ?? "";
    if (!CHAIN_ID.test(id) || out.some((c) => c.id === id)) continue;
    if (r.chapters.length === 0 || r.chapters.length > CHAPTERS_MAX) continue;
    const lessons: string[] = [];
    const ok = r.chapters.every((ch, i) => {
      const lesson = ch.lesson ?? "";
      if (ch.n !== String(i + 1) || !LESSON_ID.test(lesson) || lessons.includes(lesson)) return false;
      lessons.push(lesson);
      return true;
    });
    if (ok) out.push({ id, title: r.title ?? id, lessons });
  }
  return out;
}
