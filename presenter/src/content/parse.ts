import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import type { Token, Tokens } from "marked";
import { MODES } from "../../../packages/trace/src/types.ts";
import type { Mode } from "../../../packages/trace/src/types.ts";
import { ALL_CATEGORIES } from "../catalog/labs.ts";
import { OPTIONAL_SERVICES } from "../config.ts";
import { TerminalTextError, validateTerminalText } from "../terminal.ts";
import { VICTIM_ACTIONS, VictimCommandError, parseVictimCommand } from "../../../packages/trace/src/victim.ts";
import { ATTACKER_PAGES } from "../../../packages/trace/src/attacker-pages.ts";
import { MAILBOX_ADDRESSES, isMailboxAddress } from "../../../packages/trace/src/mailboxes.ts";
import { isAttackerWeb } from "../../shared/attacker-web.ts";
import { FIELD_NAME, checkNotes, guideSteps, recapCwe } from "./guide.ts";
import type { GuideStep, RecapCwe } from "./guide.ts";

/** Values lessons may use as `{{name}}`. Any other placeholder is a ContentError. */
export interface LessonVars {
  collector: string;
}

/** The one image source a lesson may use: a self-hosted SVG diagram in presenter/public/img/diagrams/. */
export const DIAGRAM_SRC = /^\/img\/diagrams\/[a-z0-9-]{1,64}\.svg$/;
const PUBLIC_DIR = fileURLToPath(new URL("../../public/", import.meta.url));

/** Every image in a step must be a diagram that exists, with alt text: anything else is a ContentError. */
function checkImages(markdown: string, file: string, step: string): void {
  markedLexer.walkTokens(markedLexer.lexer(markdown), (t) => {
    if (t.type !== "image") return;
    const { href, text } = t as Tokens.Image;
    if (!DIAGRAM_SRC.test(href)) throw new ContentError(file, `image "${href}" must be a self-hosted diagram, /img/diagrams/<name>.svg (step "${step}")`);
    if (!existsSync(join(PUBLIC_DIR, href.slice(1)))) throw new ContentError(file, `image "${href}" does not exist in presenter/public (step "${step}")`);
    if (text.trim() === "") throw new ContentError(file, `image "${href}" needs alt text (step "${step}")`);
  });
}

const VICTIM_LINK_MAX = 2048;
/** Lexes as render.ts's Marked does (GFM); only used to see where victim-bot fences sit. */
const markedLexer = new Marked({ gfm: true });
/** A stand-in mode base (`/v/<variant>/<mode>/`) that victim-links are resolved against at parse time. */
const LINK_BASE = new URL("http://victim-link.invalid/v/x/y/");

/**
 * A victim-link is one relative line: not "/" or "//…", no scheme (a ":" before the first "?"). Spaces
 * are fine (a payload reads better with them; the URL parser percent-encodes them), other whitespace is not.
 */
function checkVictimLink(text: string): boolean {
  if (text === "" || text.length > VICTIM_LINK_MAX) return false;
  if (/[^\S ]|\\/.test(text) || text.startsWith("/")) return false;
  // Edge spaces and C0 controls are stripped by URL parsers, which would hide a "//host" start.
  if (text !== text.trim() || [...text].some((ch) => ch.charCodeAt(0) < 0x20)) return false;
  // A scheme ("javascript:") comes before any "?" or "#": a colon in the query or fragment is data.
  if (text.split(/[?#]/)[0]!.includes(":")) return false;
  // It must stay under the mode's folder: "../fixed/login" (or "%2e%2e/…", which URL parsers treat
  // the same) would leave the mode the presenter picked (CR5).
  let url: URL;
  try {
    url = new URL(text, LINK_BASE);
  } catch {
    return false;
  }
  return url.origin === LINK_BASE.origin && url.pathname.startsWith(LINK_BASE.pathname);
}

/**
 * The texts of the `kind` fences Markdown sees in `markdown`, or null when one sits inside a list,
 * a quote or anything else but the top level. victim-bot: render.ts numbers the Run buttons by
 * Markdown's view, the server by extractCommands' line-based one, and the two agree only for
 * top-level fences (CR4). victim-mail: a mailbox opens from the Demo's own text, never a nested aside.
 */
function topLevel(markdown: string, kind: CommandTarget): string[] | null {
  const tokens = markedLexer.lexer(markdown);
  const isKind = (t: Token) => t.type === "code" && commandTargetOf((t as Tokens.Code).lang ?? "") === kind;
  let all = 0;
  markedLexer.walkTokens(tokens, (t) => {
    if (isKind(t)) all++;
  });
  const top = tokens.filter(isKind).map((t) => (t as Tokens.Code).text.trim());
  return top.length === all ? top : null;
}

export const STEP_NAMES = ["What", "Demo", "Why", "Fix", "Recap"] as const;
export type StepName = (typeof STEP_NAMES)[number];
/** The Demo step's number (1-based), the only step whose victim-bot fences Run may use. */
export const DEMO_STEP = 2;

/** The Demo step of a parsed lesson (every lesson has the five steps, in order). */
export function demoStep(variant: Pick<Variant, "steps">): Step {
  return variant.steps[DEMO_STEP - 1]!;
}

export const COMMAND_TARGETS = ["victim", "victim-link", "victim-mail", "victim-bot", "attacker-terminal", "attacker-web"] as const;
export type CommandTarget = (typeof COMMAND_TARGETS)[number];

export interface Command {
  where: CommandTarget;
  text: string;
}

export interface Step {
  name: StepName;
  markdown: string;
  commands: Command[];
}

export type TargetService = "shop" | "portal" | "intranet";
const TARGET_SERVICES: readonly string[] = ["shop", "portal", "intranet"];

export interface VariantMeta {
  id: string;
  /** A category of one of the labs (presenter/src/catalog/labs.ts). */
  category: string;
  vulnerability: string;
  title: string;
  target: TargetService;
  entry: string;
  modes: Mode[];
  cwe: string;
  cheatsheet: string;
  source: string;
  /** Position among a category's lessons; lessons without one come last, by file name. */
  order?: number;
  /** How dangerous the exploitation is, 1 to 5 (5: code execution or full takeover). */
  severity: number;
  /** One line on why: the stars' accessible description and tooltip. */
  severityReason: string;
  /** The guided presentation's front-matter keys, by 1-based guide step (only the steps that have keys). */
  guide?: Record<number, GuideMeta>;
  /** `needs: <name>[, …]`: the optional services (config.optional, behind a Compose profile) the lesson needs running. */
  needs?: string[];
  /** `copy: <n>`: the 1-based Demo fence (a victim one) that C copies, the lesson's payload (default: the first victim fence). */
  copy?: number;
  /** `summary-vulnerability`, `summary-exploit`, `summary-fix`: the stage's recap slide (all three, required). */
  summary: Summary;
  /** `reset-before: true`: an agenda move to this lesson resets its system first (the only accepted value). */
  resetBefore?: true;
  /** `notes-<n>`, `notes-what|why|fix|recap`: the speaker's notes, shown only in the presenter window (never on a lesson page). */
  notes?: LessonNotes;
}

/** The speaker's notes: per attack step (1-based), and for the lesson's What, Why, Fix and Recap pages. Backticks are code. */
export interface LessonNotes {
  steps?: Record<number, string>;
  what?: string;
  why?: string;
  fix?: string;
  recap?: string;
}

/** The longest notes-what, notes-why, notes-fix and notes-recap (a step's note is bound by WHY_MAX). */
export const NOTES_PAGE_MAX = 600;

/** The recap slide's three blocks: the flaw, what the Vulnerable demo did and got, what Fixed does. Backticks are code. */
export interface Summary {
  vulnerability: string;
  exploit: string;
  fix: string;
}

/** The longest summary-* value. */
export const SUMMARY_MAX = 200;
const SUMMARY_PARTS = ["vulnerability", "exploit", "fix"] as const;

/** `guide-<n>: caption`, `guide-<n>-field: name`, `guide-<n>-submit: default | name`, `guide-<n>-why: text`, `guide-<n>-highlight: text`, `guide-<n>-wait: seconds`. */
export interface GuideMeta {
  caption?: string;
  field?: string;
  submit?: string;
  /** One or two sentences under the step's status line: why the step, and what its command or payload does. */
  why?: string;
  /** The text in the step's result the room should notice: plain, matched literally (content/guide.ts checks where it may stand). */
  highlight?: string;
  /**
   * Seconds the stage waits for this step's answer (a page that loads slowly, such as one a language model writes),
   * in place of its usual waits for the page, the highlight and the still when longer than them (never shorter): a
   * whole number from 1 to WAIT_MAX_S. A submit's answer is waited for from the submit, after the typing.
   */
  wait?: number;
}

/** The longest guide-<n>-wait, in seconds. */
export const WAIT_MAX_S = 60;
const WAIT_SECONDS = /^[1-9]\d?$/;

/** The longest guide-<n>-why, and the bound the fallback from the prose is cut to. */
export const WHY_MAX = 300;
/** The longest guide-<n>-highlight (frame.js refuses a longer one). */
export const HIGHLIGHT_MAX = 120;
// eslint-disable-next-line no-control-regex -- a highlight is one line of plain text: frame.js refuses these
const CONTROL = /[\u0000-\u001f\u007f]/;

export interface Variant {
  meta: VariantMeta;
  steps: Step[];
  /** The Demo's guided-presentation steps, one per command fence (content/guide.ts). */
  guide: GuideStep[];
  /** The Recap's link to the lesson's CWE, for the recap slide (read at load, so a missing one is a ContentError then). */
  recapCwe: RecapCwe;
}

const GUIDE_KEY = /^guide-(\d+)(?:-(field|submit|why|highlight|wait))?$/;

/** Collects the guide keys; a malformed key, step 0, an empty value or a bad field name is a ContentError. */
function guideMeta(data: Record<string, string>, file: string): Record<number, GuideMeta> | undefined {
  const out: Record<number, GuideMeta> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith("guide")) continue;
    const m = GUIDE_KEY.exec(key);
    if (!m) throw new ContentError(file, `unknown front matter key "${key}" (guide keys are guide-<n>, guide-<n>-field, guide-<n>-submit, guide-<n>-why, guide-<n>-highlight and guide-<n>-wait)`);
    const n = Number(m[1]);
    if (!Number.isSafeInteger(n) || n < 1 || m[1]!.startsWith("0")) throw new ContentError(file, `${key}: guide steps count from 1`);
    if (value === "") throw new ContentError(file, `${key} is empty`);
    const entry = (out[n] ??= {});
    if (m[2] === "field") {
      if (!FIELD_NAME.test(value)) throw new ContentError(file, `${key}: "${value}" is not a field name (letters, digits, _ and -, starting with a letter)`);
      entry.field = value;
    } else if (m[2] === "submit") {
      if (value !== "default" && !FIELD_NAME.test(value)) throw new ContentError(file, `${key}: "${value}" is not "default" or a button name`);
      entry.submit = value;
    } else if (m[2] === "why") {
      if (value.length > WHY_MAX) throw new ContentError(file, `${key} is longer than ${WHY_MAX} characters`);
      entry.why = value;
    } else if (m[2] === "highlight") {
      if (value.length > HIGHLIGHT_MAX) throw new ContentError(file, `${key} is longer than ${HIGHLIGHT_MAX} characters`);
      if (CONTROL.test(value)) throw new ContentError(file, `${key} has a control character`);
      entry.highlight = value;
    } else if (m[2] === "wait") {
      if (!WAIT_SECONDS.test(value) || Number(value) > WAIT_MAX_S) throw new ContentError(file, `${key} must be a whole number of seconds from 1 to ${WAIT_MAX_S}`);
      entry.wait = Number(value);
    } else {
      entry.caption = value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const NOTES_KEY = /^notes-(?:(\d+)|(what|why|fix|recap))$/;

/** Collects the notes keys (R10); the step numbers are checked against the Demo by checkNotes. */
function notesMeta(data: Record<string, string>, file: string): LessonNotes | undefined {
  const out: LessonNotes = {};
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith("notes")) continue;
    const m = NOTES_KEY.exec(key);
    if (!m) throw new ContentError(file, `unknown front matter key "${key}" (notes keys are notes-<n>, notes-what, notes-why, notes-fix and notes-recap)`);
    let max = NOTES_PAGE_MAX;
    let n = 0;
    if (m[1] !== undefined) {
      n = Number(m[1]);
      if (!Number.isSafeInteger(n) || n < 1 || m[1].startsWith("0")) throw new ContentError(file, `${key}: notes steps count from 1`);
      max = WHY_MAX;
    }
    if (value === "") throw new ContentError(file, `${key} is empty`);
    if (value.length > max) throw new ContentError(file, `${key} is longer than ${max} characters`);
    if (CONTROL.test(value)) throw new ContentError(file, `${key} has a control character`);
    if (m[1] !== undefined) (out.steps ??= {})[n] = value;
    else out[m[2] as "what" | "why" | "fix" | "recap"] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The three summary keys, all required; a missing, empty, too long or unknown summary-… key is a ContentError. */
function summaryMeta(data: Record<string, string>, file: string): Summary {
  const known = SUMMARY_PARTS.map((p) => `summary-${p}`);
  for (const key of Object.keys(data)) {
    if (key.startsWith("summary") && !known.includes(key)) {
      throw new ContentError(file, `unknown front matter key "${key}" (summary keys are ${known.join(", ")})`);
    }
  }
  for (const key of known) {
    const value = data[key];
    if (value === undefined) throw new ContentError(file, `missing front matter key "${key}"`);
    if (value === "") throw new ContentError(file, `${key} is empty`);
    if (value.length > SUMMARY_MAX) throw new ContentError(file, `${key} is longer than ${SUMMARY_MAX} characters`);
  }
  return { vulnerability: data["summary-vulnerability"]!, exploit: data["summary-exploit"]!, fix: data["summary-fix"]! };
}

export class ContentError extends Error {
  file: string;
  reason: string;
  constructor(file: string, reason: string) {
    super(`${file}: ${reason}`);
    this.name = "ContentError";
    this.file = file;
    this.reason = reason;
  }
}

const REQUIRED_KEYS = ["id", "category", "vulnerability", "title", "target", "entry", "modes", "cwe", "severity", "severity_reason", "cheatsheet", "source"] as const;

function parseFrontMatter(lines: string[], file: string): { data: Record<string, string>; bodyStart: number } {
  if (lines[0]?.trim() !== "---") throw new ContentError(file, "front matter must start with ---");
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) throw new ContentError(file, "front matter is not closed with ---");
  const data: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    if (line.trim() === "") continue;
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!m) throw new ContentError(file, `bad front matter line: ${line}`);
    data[m[1]!] = m[2]!.trim();
  }
  return { data, bodyStart: end + 1 };
}

/** The names a lesson may list in `needs:` by default: the optional services' (the presenter passes its config's). */
const OPTIONAL_NAMES: readonly string[] = OPTIONAL_SERVICES.map((o) => o.name);

/** `needs: a, b`: each an optional service, none empty or twice; a ContentError otherwise. */
function parseNeeds(value: string, file: string, allowed: readonly string[]): string[] {
  const names = value.split(",").map((n) => n.trim());
  for (const [i, name] of names.entries()) {
    if (name === "") throw new ContentError(file, `needs: an empty name in "${value}"`);
    if (!allowed.includes(name)) throw new ContentError(file, `needs: unknown optional service "${name}" (known: ${allowed.join(", ") || "none"})`);
    if (names.indexOf(name) !== i) throw new ContentError(file, `needs: "${name}" is named twice`);
  }
  return names;
}

function buildMeta(data: Record<string, string>, file: string, categories: readonly string[], needsAllowed: readonly string[]): VariantMeta {
  for (const key of REQUIRED_KEYS) {
    if (!data[key]) throw new ContentError(file, `missing front matter key "${key}"`);
  }
  const d = data as Record<(typeof REQUIRED_KEYS)[number], string>;
  if (!/^[a-z0-9-]+$/.test(d.id)) throw new ContentError(file, `id "${d.id}" must match /^[a-z0-9-]+$/`);
  if (!categories.includes(d.category)) throw new ContentError(file, `unknown category "${d.category}": no lab lists it`);
  if (!TARGET_SERVICES.includes(d.target)) throw new ContentError(file, `unknown target "${d.target}"`);
  const modes = d.modes.split(",").map((m) => m.trim());
  for (const m of modes) {
    if (!(MODES as readonly string[]).includes(m)) throw new ContentError(file, `unknown mode "${m}"`);
  }
  // The page opens on vulnerable, and the Fix step diffs vulnerable against fixed.
  if (!modes.includes("vulnerable") || !modes.includes("fixed")) {
    throw new ContentError(file, `modes must include "vulnerable" and "fixed", got "${d.modes}"`);
  }
  if (!/^[1-5]$/.test(d.severity)) throw new ContentError(file, `severity must be an integer from 1 to 5, got "${d.severity}"`);
  if (data.order !== undefined && !/^\d+$/.test(data.order)) throw new ContentError(file, `order must be an integer, got "${data.order}"`);
  if (data.copy !== undefined && !/^[1-9]\d*$/.test(data.copy)) throw new ContentError(file, `copy must be a step number from 1, got "${data.copy}"`);
  const guide = guideMeta(data, file);
  const summary = summaryMeta(data, file);
  const notes = notesMeta(data, file);
  const needs = data.needs !== undefined ? parseNeeds(data.needs, file, needsAllowed) : undefined;
  const resetBefore = data["reset-before"];
  if (resetBefore !== undefined && resetBefore !== "true") throw new ContentError(file, 'reset-before must be "true" (leave it out otherwise)');
  return {
    ...(resetBefore !== undefined ? { resetBefore: true as const } : {}),
    ...(notes !== undefined ? { notes } : {}),
    ...(needs !== undefined ? { needs } : {}),
    ...(data.order !== undefined ? { order: Number(data.order) } : {}),
    ...(data.copy !== undefined ? { copy: Number(data.copy) } : {}),
    ...(guide !== undefined ? { guide } : {}),
    summary,
    id: d.id,
    category: d.category,
    vulnerability: d.vulnerability,
    title: d.title,
    target: d.target as TargetService,
    entry: d.entry,
    modes: modes as Mode[],
    cwe: d.cwe,
    severity: Number(d.severity),
    severityReason: d.severity_reason,
    cheatsheet: d.cheatsheet,
    source: d.source,
  };
}

interface RawStep {
  heading: string;
  lines: string[];
}

// Fenced code blocks as CommonMark (and marked, which renders them) defines them: an opening fence
// of three or more backticks or tildes, indented by up to three spaces, then the info string; it
// closes with a fence of the same character, at least as long, indented by up to three spaces and
// followed only by spaces. Content lines lose up to the opening fence's indentation.
interface OpenFence {
  marker: string;
  indent: number;
  info: string;
}

function openingFence(line: string): OpenFence | null {
  const m = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m) return null;
  const info = m[3]!.trim();
  if (m[2]![0] === "`" && info.includes("`")) return null; // not a fence: inline code
  return { marker: m[2]!, indent: m[1]!.length, info };
}

function closesFence(line: string, open: OpenFence): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return m !== null && m[1]![0] === open.marker[0] && m[1]!.length >= open.marker.length;
}

/** The command target named by a fence's info string: its first word, as render.ts reads it. */
export function commandTargetOf(info: string): CommandTarget | null {
  const word = info.trim().split(/\s+/)[0] ?? "";
  return (COMMAND_TARGETS as readonly string[]).includes(word) ? (word as CommandTarget) : null;
}

/** Splits the body at `## ` headings that are not inside a fenced code block. */
function splitSteps(lines: string[]): RawStep[] {
  const steps: RawStep[] = [];
  let fence: OpenFence | null = null;
  for (const line of lines) {
    if (fence === null && line.startsWith("## ")) {
      steps.push({ heading: line.slice(3).trim(), lines: [] });
      continue;
    }
    if (fence === null) fence = openingFence(line);
    else if (closesFence(line, fence)) fence = null;
    steps.at(-1)?.lines.push(line);
  }
  return steps;
}

function extractCommands(lines: string[]): Command[] {
  const commands: Command[] = [];
  let fence: OpenFence | null = null;
  let where: CommandTarget | null = null;
  let buf: string[] = [];
  for (const line of lines) {
    if (fence === null) {
      fence = openingFence(line);
      if (fence) {
        where = commandTargetOf(fence.info);
        buf = [];
      }
    } else if (closesFence(line, fence)) {
      if (where) commands.push({ where, text: buf.join("\n").replace(/\s+$/, "") });
      fence = null;
      where = null;
    } else {
      const strip = Math.min(fence.indent, /^ */.exec(line)![0].length);
      buf.push(line.slice(strip));
    }
  }
  return commands;
}

/**
 * Replaces every `{{name}}` with its value from `vars`; a placeholder not in `vars` is a ContentError.
 * `\{{` is a literal `{{` (in prose and in fences), so a lesson can show a template payload.
 */
export function substitutePlaceholders(source: string, vars: Partial<LessonVars>, file: string): string {
  return source.replace(/\\\{\{|\{\{\s*([^{}\n]*?)\s*\}\}/g, (whole, name: string | undefined) => {
    if (name === undefined) return "{{";
    if (Object.hasOwn(vars, name)) return vars[name as keyof LessonVars]!;
    throw new ContentError(file, `unknown placeholder ${whole}`);
  });
}

const KNOWN_CATEGORIES = ALL_CATEGORIES.map((c) => c.id);

/**
 * `categories` are the category ids the labs list (every lab's by default); `needsAllowed` the optional
 * services a lesson may name in `needs:` (the config's; by default every optional service there is).
 */
export function parseVariant(source: string, file: string, vars: Partial<LessonVars> = {}, categories: readonly string[] = KNOWN_CATEGORIES, needsAllowed: readonly string[] = OPTIONAL_NAMES): Variant {
  // Editors on Windows may save a UTF-8 byte order mark; it is not part of the front matter.
  source = substitutePlaceholders(source.replace(/^\uFEFF/, ""), vars, file);
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const { data, bodyStart } = parseFrontMatter(lines, file);
  const meta = buildMeta(data, file, categories, needsAllowed);
  const raw = splitSteps(lines.slice(bodyStart));
  if (raw.length !== STEP_NAMES.length) {
    throw new ContentError(file, `expected five steps (${STEP_NAMES.join(", ")}), found ${raw.length}`);
  }
  const steps = raw.map((r, i): Step => {
    if (r.heading !== STEP_NAMES[i]) {
      throw new ContentError(file, `steps out of order: expected "## ${STEP_NAMES[i]}" at position ${i + 1}, found "## ${r.heading}"`);
    }
    const commands = extractCommands(r.lines);
    const markdown = r.lines.join("\n").trim();
    checkImages(markdown, file, r.heading);
    // Run always names a Demo-step fence: anywhere else its button would run the wrong one (CR2). A
    // mailbox opens from the Demo too, where the guided presentation can play it.
    for (const kind of ["victim-bot", "victim-mail"] as const) {
      const own = commands.filter((c) => c.where === kind).map((c) => c.text.trim());
      const seen = topLevel(markdown, kind);
      if (seen === null || seen.length !== own.length || seen.some((t, j) => t !== own[j])) {
        throw new ContentError(file, `a ${kind} fence must stand on its own, not inside a list, a quote or HTML (step "${r.heading}")`);
      }
      if (own.length > 0 && i !== DEMO_STEP - 1) throw new ContentError(file, `${kind} fences belong in the Demo step (step "${r.heading}")`);
    }
    // Every attacker-terminal command must pass Send's own check, or Send would refuse it on stage.
    for (const c of commands) {
      if (c.where === "victim-bot") {
        let action: keyof typeof VICTIM_ACTIONS;
        try {
          ({ action } = parseVictimCommand(c.text));
        } catch (e) {
          if (e instanceof VictimCommandError) throw new ContentError(file, `${e.message} (step "${r.heading}")`);
          throw e;
        }
        // The bot signs in to the action's target and opens its pages there: it must be the lesson's.
        const acts = VICTIM_ACTIONS[action].target;
        if (acts !== meta.target) {
          throw new ContentError(file, `victim action "${action}" acts on the ${acts}, not on this lesson's target "${meta.target}" (step "${r.heading}")`);
        }
      }
      if (c.where === "victim-link" && !checkVictimLink(c.text)) {
        throw new ContentError(file, `victim-link must be a relative path on one line, at most ${VICTIM_LINK_MAX} characters (step "${r.heading}")`);
      }
      if (c.where === "victim-mail" && !isMailboxAddress(c.text)) {
        throw new ContentError(file, `victim-mail must be one of the mailboxes: ${MAILBOX_ADDRESSES.join(", ")} (step "${r.heading}")`);
      }
      if (c.where === "attacker-web" && !isAttackerWeb(c.text)) {
        throw new ContentError(file, `attacker-web must name one of the collector's pages: ${ATTACKER_PAGES.join(", ")} (step "${r.heading}")`);
      }
      if (c.where !== "attacker-terminal") continue;
      if (c.text.includes("\n")) {
        throw new ContentError(file, `an attacker-terminal command must be a single line (step "${r.heading}"); split a multi-step attack into several fences`);
      }
      try {
        validateTerminalText(c.text);
      } catch (e) {
        if (e instanceof TerminalTextError) throw new ContentError(file, `an attacker-terminal command can't be sent (step "${r.heading}"): ${e.message}`);
        throw e;
      }
    }
    return { name: STEP_NAMES[i]!, markdown, commands };
  });
  const guide = guideSteps({ meta, steps }, file);
  checkNotes({ meta, guide }, file);
  return { meta, steps, guide, recapCwe: recapCwe({ meta, steps }, file) };
}
