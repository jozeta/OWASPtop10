// Breach chains: existing lessons presented as one breach story (content/chains/<id>.md). A chain is content only:
// no shared state, each lesson keeps its own per-mode state. A chapter's handoff is a value that really is on both
// sides; test/unit/chains-handoffs.test.ts checks every one against the lessons and the seeds.
//
// The file:
//   ---
//   id: <id>            ^[a-z][a-z0-9-]{2,40}$, the file is <id>.md
//   title: <text>       at most 80
//   summary: <text>     at most 300
//   ---
//   ## Chapter <n>: <title>          n = 1..N in order, 3 to 8 chapters
//
//   lesson: <lesson id>              required, a live lesson, once per chain
//   handoff: <value> | <from lesson> -> <to lesson>   optional; from an earlier chapter, to this one
//   notes: <text>                    optional, at most 600 (the presenter window only)
//   fix: <text>                      required, at most 120 (the breach slide's line for this chapter)
//
//   <the story: one paragraph, at most 400, plain text with `backticks` as code>
//
//   ## The breach
//
//   <one paragraph, at most 400>
// Anything else is a ContentError naming the file and line.
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { listDir } from "./load.ts";
import type { CatalogEntry } from "./load.ts";
import { ContentError, NOTES_PAGE_MAX } from "./parse.ts";

export const CHAIN_ID = /^[a-z][a-z0-9-]{2,40}$/;
export const CHAIN_TITLE_MAX = 80;
export const CHAIN_SUMMARY_MAX = 300;
export const CHAPTER_TITLE_MAX = 80;
export const STORY_MAX = 400;
export const BREACH_MAX = 400;
export const CHAPTER_NOTES_MAX = NOTES_PAGE_MAX;
export const CHAPTER_FIX_MAX = 120;
export const HANDOFF_VALUE_MAX = 60;
export const CHAPTERS_MIN = 3;
export const CHAPTERS_MAX = 8;

export interface Handoff {
  /** The value carried, as both lessons show it (1 to 60 characters). */
  value: string;
  /** The lesson id of an earlier chapter that shows it. */
  from: string;
  /** This chapter's lesson id, which uses it. */
  to: string;
}

export interface Chapter {
  /** 1-based. */
  n: number;
  title: string;
  lessonId: string;
  /** One paragraph, plain text with `backticks` as code. */
  story: string;
  /** The presenter window's notes for the chapter slide. */
  notes?: string;
  /** The breach slide's line: what this chapter's Fix does. */
  fix: string;
  handoff?: Handoff;
}

export interface Chain {
  id: string;
  title: string;
  summary: string;
  chapters: Chapter[];
  /** The breach slide's paragraph. */
  breach: string;
}

// C0, DEL, C1 and the Unicode line and paragraph separators.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const FRONT_KEYS = ["id", "title", "summary"] as const;
const CHAPTER_KEYS = ["lesson", "handoff", "notes", "fix"] as const;
type ChapterKey = (typeof CHAPTER_KEYS)[number];
const CHAPTER_HEADING = /^## Chapter ([1-9]\d*):\s*(.*)$/;
const BREACH_HEADING = "## The breach";
const KEY_LINE = /^([A-Za-z][\w-]*):\s*(.*)$/;

interface Line {
  n: number;
  text: string;
}

/** One paragraph's lines joined with spaces. */
const joined = (lines: Line[]) => lines.map((l) => l.text.trim()).join(" ");

/** Splits lines into paragraphs at blank lines. */
function paragraphs(lines: Line[]): Line[][] {
  const out: Line[][] = [];
  let current: Line[] = [];
  for (const line of lines) {
    if (line.text.trim() === "") {
      if (current.length) out.push(current);
      current = [];
    } else current.push(line);
  }
  if (current.length) out.push(current);
  return out;
}

export function parseChain(text: string, file: string, catalog: readonly CatalogEntry[]): Chain {
  const fail = (line: number, reason: string): never => {
    throw new ContentError(file, `line ${line}: ${reason}`);
  };
  const checkText = (line: number, what: string, value: string, max: number): string => {
    if (value === "") fail(line, `${what} is empty`);
    if (CONTROL.test(value)) fail(line, `${what} holds a control character`);
    if (value.length > max) fail(line, `${what} is longer than ${max} characters`);
    return value;
  };
  /** Text the slides render with `backticks` as code: checkText, and the backticks come in pairs. */
  const checkProse = (line: number, what: string, value: string, max: number): string => {
    checkText(line, what, value, max);
    if ((value.match(/`/g)?.length ?? 0) % 2 === 1) fail(line, `${what} has an unpaired backtick`);
    return value;
  };
  const lines: Line[] = text.split(/\r?\n/).map((t, i) => ({ n: i + 1, text: t }));

  // Front matter.
  if (lines[0]?.text.trim() !== "---") fail(1, "front matter must start with ---");
  const end = lines.findIndex((l, i) => i > 0 && l.text.trim() === "---");
  if (end < 0) fail(1, "front matter is not closed with ---");
  const front = new Map<string, Line>();
  for (const line of lines.slice(1, end)) {
    if (line.text.trim() === "") continue;
    const m = KEY_LINE.exec(line.text);
    if (!m) fail(line.n, `bad front matter line: ${line.text}`);
    const key = m![1]!;
    if (!(FRONT_KEYS as readonly string[]).includes(key)) fail(line.n, `unknown front matter key "${key}" (a chain has ${FRONT_KEYS.join(", ")})`);
    if (front.has(key)) fail(line.n, `"${key}" is set twice`);
    front.set(key, { n: line.n, text: m![2]!.trim() });
  }
  for (const key of FRONT_KEYS) if (!front.get(key)?.text) fail(end + 1, `missing front matter key "${key}"`);
  const id = front.get("id")!;
  if (!CHAIN_ID.test(id.text)) fail(id.n, `id "${id.text}" must match ${CHAIN_ID.source}`);
  const title = front.get("title")!;
  const summary = front.get("summary")!;
  checkText(title.n, "title", title.text, CHAIN_TITLE_MAX);
  checkText(summary.n, "summary", summary.text, CHAIN_SUMMARY_MAX);

  // The body's sections.
  const sections: { heading: Line; body: Line[] }[] = [];
  for (const line of lines.slice(end + 1)) {
    if (line.text.startsWith("#")) {
      if (!CHAPTER_HEADING.test(line.text) && line.text.trim() !== BREACH_HEADING) {
        fail(line.n, `unknown heading "${line.text.trim()}" (a chain has "## Chapter <n>: <title>" sections, then "${BREACH_HEADING}")`);
      }
      sections.push({ heading: line, body: [] });
    } else if (sections.length) sections.at(-1)!.body.push(line);
    else if (line.text.trim() !== "") fail(line.n, "text before the first chapter");
  }

  const live = new Set(catalog.filter((e) => e.live).flatMap((e) => e.shown.map((v) => v.meta.id)));
  const chapters: Chapter[] = [];
  let breach: string | undefined;
  for (const { heading, body } of sections) {
    if (heading.text.trim() === BREACH_HEADING) {
      if (breach !== undefined) fail(heading.n, `"${BREACH_HEADING}" twice`);
      const paras = paragraphs(body);
      if (paras.length === 0) fail(heading.n, "The breach is empty");
      if (paras.length > 1) fail(paras[1]![0]!.n, "The breach is one paragraph");
      breach = checkProse(paras[0]![0]!.n, "The breach", joined(paras[0]!), BREACH_MAX);
      continue;
    }
    const m = CHAPTER_HEADING.exec(heading.text)!;
    const n = Number(m[1]);
    if (breach !== undefined) fail(heading.n, `chapter ${n} after The breach (it is the last section)`);
    if (n !== chapters.length + 1) fail(heading.n, `chapter ${n} should be chapter ${chapters.length + 1} (chapters are numbered 1..N in order)`);
    const chapterTitle = m[2]!.trim();
    if (chapterTitle === "") fail(heading.n, `chapter ${n} has no title`);
    checkText(heading.n, `chapter ${n}'s title`, chapterTitle, CHAPTER_TITLE_MAX);

    const paras = paragraphs(body);
    const keys = new Map<ChapterKey, Line>();
    for (const line of paras[0] ?? []) {
      const k = KEY_LINE.exec(line.text);
      if (!k) fail(line.n, `expected a key line (${CHAPTER_KEYS.join(", ")}), then a blank line and the story`);
      const key = k![1]! as ChapterKey;
      if (!CHAPTER_KEYS.includes(key)) fail(line.n, `unknown key "${key}" (a chapter has ${CHAPTER_KEYS.join(", ")})`);
      if (keys.has(key)) fail(line.n, `${key} is set twice`);
      keys.set(key, { n: line.n, text: k![2]!.trim() });
    }
    const lessonLine = keys.get("lesson");
    if (!lessonLine) fail(heading.n, `chapter ${n} has no lesson: line`);
    const fixLine = keys.get("fix");
    if (!fixLine) fail(heading.n, `chapter ${n} has no fix: line`);
    if (paras.length < 2) fail(heading.n, `chapter ${n} has no story (a paragraph after its keys)`);
    if (paras.length > 2) fail(paras[2]![0]!.n, `chapter ${n} has more than one story paragraph`);

    const lessonId = lessonLine!.text;
    if (!live.has(lessonId)) fail(lessonLine!.n, `unknown lesson "${lessonId}" (a chapter's lesson must exist and be live)`);
    const earlier = chapters.find((c) => c.lessonId === lessonId);
    if (earlier) fail(lessonLine!.n, `lesson "${lessonId}" is already chapter ${earlier.n} (a lesson is in a chain once)`);

    const chapter: Chapter = {
      n,
      title: chapterTitle,
      lessonId,
      story: checkProse(paras[1]![0]!.n, `chapter ${n}'s story`, joined(paras[1]!), STORY_MAX),
      fix: checkProse(fixLine!.n, "fix", fixLine!.text, CHAPTER_FIX_MAX),
    };
    const notes = keys.get("notes");
    if (notes) chapter.notes = checkProse(notes.n, "notes", notes.text, CHAPTER_NOTES_MAX);
    const handoff = keys.get("handoff");
    if (handoff) {
      const at = handoff.text.lastIndexOf(" | ");
      const ends = at < 0 ? null : /^(\S+)\s*->\s*(\S+)$/.exec(handoff.text.slice(at + 3).trim());
      if (!ends) fail(handoff.n, `handoff must read "<value> | <from lesson> -> <to lesson>"`);
      const value = checkText(handoff.n, "handoff value", handoff.text.slice(0, at).trim(), HANDOFF_VALUE_MAX);
      const [, from, to] = ends!;
      if (!chapters.some((c) => c.lessonId === from)) fail(handoff.n, `handoff: from "${from}" is not an earlier chapter's lesson`);
      if (to !== lessonId) fail(handoff.n, `handoff: to "${to}" is not this chapter's lesson ("${lessonId}")`);
      chapter.handoff = { value, from: from!, to: to! };
    }
    chapters.push(chapter);
  }
  const last = lines.length;
  if (chapters.length < CHAPTERS_MIN || chapters.length > CHAPTERS_MAX) {
    fail(last, `${chapters.length} chapters: a chain has ${CHAPTERS_MIN} to ${CHAPTERS_MAX}`);
  }
  if (breach === undefined) fail(last, `no "${BREACH_HEADING}" section (it follows the last chapter)`);
  return { id: id.text, title: title.text, summary: summary.text, chapters, breach: breach! };
}

/**
 * Loads every `<id>.md` in `dir` (content/chains), in file name order; other names are skipped, and a `*.md` that is
 * not a regular file (a folder, a symlink) is a ContentError. No folder is no chains. Called after
 * loadCatalog, since a chapter's lesson must be in the catalog.
 */
export async function loadChains(dir: string, catalog: readonly CatalogEntry[]): Promise<Chain[]> {
  const chains: Chain[] = [];
  for (const name of await listDir(dir)) {
    if (!name.endsWith(".md")) continue;
    const file = join(dir, name);
    if (!(await lstat(file)).isFile()) throw new ContentError(file, "is not a file (a chain is a regular <id>.md file)");
    const chain = parseChain(await readFile(file, "utf8"), file, catalog);
    if (name !== `${chain.id}.md`) throw new ContentError(file, `chain "${chain.id}" must be in ${chain.id}.md`);
    chains.push(chain);
  }
  return chains;
}
