// The guided presentation's steps: one per command fence of a lesson's Demo step, in the order the
// deck renders them (so step n is always the n-th figure.cmd), each with the mode its section is in
// and a short plain-text caption. Built by parseVariant for every lesson, so a bad guide key or a
// drift between the deck's figures and the commands fails at load.
import { Marked } from "marked";
import type { Token, Tokens } from "marked";
import type { Mode } from "../../../packages/trace/src/types.ts";
import { ContentError, WHY_MAX, commandTargetOf, demoStep } from "./parse.ts";

export { WHY_MAX };
import type { CommandTarget, GuideMeta, Variant } from "./parse.ts";

export interface GuideStep {
  /** 1-based */
  n: number;
  where: CommandTarget;
  /** The fence's text, as Step.commands has it. */
  text: string;
  /** 0-based index among the Demo's figure.cmd (= n - 1). */
  figure: number;
  /** victim-bot only: its 0-based index among the Demo's victim-bot fences (Run's data-index). */
  botIndex?: number;
  mode: Mode;
  /** "Naive fix", "The same attack from the attacker box", "" before any label. */
  section: string;
  /** Plain text: the whole caption, for the live region. */
  caption: string;
  captionFrom: "front-matter" | "prose" | "default";
  /** The stage's title: the caption's first sentence (at most 120 characters). */
  title: string;
  /** The stage's lead: one or two sentences more of the caption (at most 240 characters), or "". */
  lead: string;
  /**
   * Under the status line: why this step, and what its command or payload does (at most WHY_MAX
   * characters): `guide-<n>-why`, else the start of the paragraph right after the fence, else "".
   * Inline code is kept in backticks; the view renders it as <code>.
   */
  why: string;
  /** victim only: the form control's name. */
  field?: string;
  /** victim only: "default" or a submit button's name. */
  submit?: string;
  /**
   * The text in this step's result the room should notice (`guide-<n>-highlight`): the stage marks it in the
   * Victim page (frame.js's nordvik:highlight) or the terminal. Only on a step of the stage's attack, never a
   * victim-bot step, and at most TERMINAL_HIGHLIGHT_MAX characters on a terminal step (one screen line).
   */
  highlight?: string;
  /** Seconds the stage waits for this step's answer, in place of its usual waits when longer (`guide-<n>-wait`, 1 to 60). */
  wait?: number;
}

/** A terminal highlight is one line of the screen: the narrowest stage terminal is wider than this. */
export const TERMINAL_HIGHLIGHT_MAX = 60;

/** A form control's name a victim step may type into (frame.js checks the same pattern). */
export const FIELD_NAME = /^[A-Za-z][\w-]{0,40}$/;
/** The longest value frame.js types. */
export const FILL_MAX = 4096;
export const CAPTION_MAX = 240;

const DEFAULT_CAPTION: Record<CommandTarget, string> = {
  victim: "Type this into the Victim pane.",
  "victim-link": "Open this link in the Victim pane.",
  "victim-mail": "Open this mailbox in the Victim pane.",
  "attacker-terminal": "Send this to the attacker terminal.",
  "victim-bot": "Have the victim do this.",
  "attacker-web": "Open the attacker's page in the Victim pane.",
};

const SECTION = /^(\d+)\. (.+?)\.?$/;
const lexer = new Marked({ gfm: true });

/**
 * The plain text of inline tokens: Markdown marks and code spans lose their syntax. An image (a
 * lesson diagram) is no text: a paragraph that is only a diagram is no caption and no why.
 */
function plain(tokens: readonly Token[] | undefined): string {
  let out = "";
  for (const t of tokens ?? []) {
    const withKids = t as Token & { tokens?: Token[]; text?: string };
    if (t.type === "image") continue;
    if (t.type === "br") out += " ";
    else if (withKids.tokens && withKids.tokens.length > 0) out += plain(withKids.tokens);
    else if (typeof withKids.text === "string") out += withKids.text;
  }
  return out;
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/** As plain(), but a code span keeps its backticks (one without a backtick inside), so the why can show it as code. */
function withCode(tokens: readonly Token[] | undefined): string {
  let out = "";
  for (const t of tokens ?? []) {
    const withKids = t as Token & { tokens?: Token[]; text?: string };
    if (t.type === "image") continue;
    if (t.type === "codespan" && typeof withKids.text === "string") out += withKids.text.includes("`") ? withKids.text : `\`${withKids.text}\``;
    else if (t.type === "br") out += " ";
    else if (withKids.tokens && withKids.tokens.length > 0) out += withCode(withKids.tokens);
    else if (typeof withKids.text === "string") out += withKids.text;
  }
  return out;
}

/** Sentences end at . ! or ? followed by a space or the end, so a dot inside a file name, an address or code doesn't end one. */
function sentences(text: string): string[] {
  return collapse(text).split(/(?<=[.!?])\s+/).filter((x) => x !== "");
}

/**
 * A caption that fits in `max` characters: the whole text, or the trailing whole sentences that
 * fit (the ones next to the fence), or the start cut on a word boundary with "…".
 */
export function shortCaption(text: string, max = CAPTION_MAX): string {
  const t = collapse(text);
  if (t.length <= max) return t;
  const all = sentences(t);
  let kept = "";
  for (let i = all.length - 1; i >= 0; i--) {
    const next = kept === "" ? all[i]! : `${all[i]!} ${kept}`;
    if (next.length > max) break;
    kept = next;
  }
  if (kept !== "") return kept;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export const TITLE_MAX = 120;

/**
 * The fallback why, from the paragraph after a fence: its first sentence or two, stopping before a
 * sentence that ends in ":" (a lead-in to the next fence), within WHY_MAX; one sentence too long is
 * cut on a word with "…". "" when the paragraph opens with a lead-in, tells what the room sees next
 * ("Now", "Then", "The page", "The trace"), or leaves less than WHY_MIN characters.
 */
export function whyFromProse(text: string): string {
  if (NOT_A_WHY.test(collapse(text))) return "";
  const why = firstSentences(text);
  return why.length >= WHY_MIN ? why : "";
}

/** Below this a fallback says too little to be a why. */
export const WHY_MIN = 40;
const NOT_A_WHY = /^(?:Now|Then|The page|The trace)\b/;

function firstSentences(text: string): string {
  const kept: string[] = [];
  for (const s of sentences(text)) {
    if (s.endsWith(":") || kept.length === 2) break;
    kept.push(s);
  }
  if (kept.length === 0) return "";
  const both = kept.join(" ");
  if (both.length <= WHY_MAX) return both;
  if (kept[0]!.length <= WHY_MAX) return kept[0]!;
  const cut = kept[0]!.slice(0, WHY_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The stage's narration of a step: the caption's first sentence is its title, and the lead is the
 * caption's next one or two sentences, or, for a caption from the front matter, the last two of the
 * paragraph before the fence. "" when there is nothing more to say.
 */
export function splitNarration(caption: string, prose: string | null, from: GuideStep["captionFrom"]): { title: string; lead: string } {
  const own = sentences(caption);
  const title = shortCaption(own[0] ?? "", TITLE_MAX);
  const more = from === "front-matter" ? (prose === null ? [] : sentences(prose).slice(-2)) : own.slice(1, 3);
  return { title, lead: more.length === 0 ? "" : shortCaption(more.join(" "), CAPTION_MAX) };
}

interface Found {
  where: CommandTarget;
  text: string;
  mode: Mode;
  section: string;
  prose: string | null;
  /** The paragraph right after the fence (code spans in backticks), or null. */
  after: string | null;
}

/** Walks the Demo's blocks in document order: sections from top-level paragraphs, captions from the last paragraph before each fence. */
function walk(markdown: string, modes: readonly Mode[], file: string): Found[] {
  const found: Found[] = [];
  let mode: Mode = "vulnerable";
  let section = "";
  let prose: string | null = null;
  // The step whose fence came last, until the next block: a paragraph then is its "after".
  let pending: Found | null = null;
  const paragraph = (tokens: Token[] | undefined, topLevel: boolean) => {
    const first = tokens?.[0];
    let rest = tokens ?? [];
    const opensSection = topLevel && first?.type === "strong" && SECTION.test(collapse(plain((first as Tokens.Strong).tokens)));
    if (pending !== null && !opensSection) {
      const text = collapse(withCode(tokens));
      pending.after = text === "" ? null : text;
    }
    pending = null;
    if (topLevel && first?.type === "strong") {
      const m = SECTION.exec(collapse(plain((first as Tokens.Strong).tokens)));
      if (m) {
        section = m[2]!;
        const named: Mode | null = /^Naive fix/.test(section) ? "naive" : /^Fixed/.test(section) ? "fixed" : /^Vulnerable/.test(section) ? "vulnerable" : null;
        if (named !== null) {
          if (!modes.includes(named)) throw new ContentError(file, `the Demo's section "${section}" is in ${named} mode, which this lesson doesn't offer`);
          mode = named;
        }
        rest = rest.slice(1);
      }
    }
    const text = collapse(plain(rest));
    prose = text === "" ? prose : text;
  };
  const blocks = (tokens: Token[], topLevel: boolean) => {
    for (const t of tokens) {
      if (t.type === "space") continue;
      if (t.type === "paragraph") paragraph((t as Tokens.Paragraph).tokens, topLevel);
      else if (t.type === "text" && (t as Tokens.Text).tokens) paragraph((t as Tokens.Text).tokens, false);
      else {
        pending = null;
        if (t.type === "code") {
          const where = commandTargetOf((t as Tokens.Code).lang ?? "");
          if (where) {
            const f: Found = { where, text: (t as Tokens.Code).text.replace(/\s+$/, ""), mode, section, prose, after: null };
            found.push(f);
            pending = f;
            prose = null;
          }
        } else if (t.type === "list") for (const item of (t as Tokens.List).items) blocks(item.tokens, false);
        else if (t.type === "blockquote") blocks((t as Tokens.Blockquote).tokens, false);
      }
    }
    // A fence that ends a list item or a quote has no paragraph after it there.
    if (!topLevel) pending = null;
  };
  blocks(lexer.lexer(markdown), true);
  return found;
}

/**
 * The Demo's payload: the 0-based figure C copies on the Demo step and the browser tests type as the
 * attack. `copy: <n>` in the front matter, else the first victim fence; undefined without one.
 */
export function copyFigure(variant: Variant): number | undefined {
  if (variant.meta.copy !== undefined) return variant.meta.copy - 1;
  const first = variant.guide.findIndex((s) => s.where === "victim");
  return first >= 0 ? first : undefined;
}

// ---- the stage: one attack, then the fix (owner, 2026-11-30) ---------------------------------------

/**
 * The steps the guided stage runs: the Demo's Vulnerable part, every step in order (a lesson's Demo
 * opens with it, so these are its first fences). Naive and Fixed stay on the lesson page.
 */
export function attackSteps(variant: Variant): GuideStep[] {
  const end = variant.guide.findIndex((s) => s.mode !== "vulnerable");
  return end < 0 ? variant.guide : variant.guide.slice(0, end);
}

/** The stage's closing slide: the Fix step's text, cut to what a slide holds. Inline code keeps its backticks. */
export interface FixSlide {
  /** The lead's first sentence (at most TITLE_MAX characters). */
  title: string;
  /** The lead's next one or two sentences (at most CAPTION_MAX), or "". */
  lead: string;
  /** The Fix step's first list, before any bold-led part ("Why the naive fix failed."): each item's first sentences, at most FIX_POINTS_MAX. */
  points: string[];
}

export const FIX_POINT_MAX = 160;
/** A slide is a summary: at most this many points (the Fix step on the lesson page has them all). */
export const FIX_POINTS_MAX = 5;
const FIX_TITLE = "The real change, from vulnerable to fixed.";

/** As sentences(), but never inside a code span: `'ping -c 2 ' . $host` is one piece of code, not two sentences. */
function codeSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let inCode = false;
  const t = collapse(text);
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "`") inCode = !inCode;
    else if (!inCode && ".!?".includes(t[i]!) && t[i + 1] === " ") {
      out.push(t.slice(start, i + 1));
      start = i + 2;
    }
  }
  if (start < t.length) out.push(t.slice(start));
  return out.filter((x) => x !== "");
}

/** A list item's text within FIX_POINT_MAX: its first whole sentences, or the first cut on a word with "…". */
function fixPoint(text: string): string {
  const t = text.replace(/\s*[;,]$/, "");
  if (t.length <= FIX_POINT_MAX) return t;
  let kept = "";
  for (const s of codeSentences(t)) {
    const next = kept === "" ? s : `${kept} ${s}`;
    if (next.length > FIX_POINT_MAX) break;
    kept = next;
  }
  if (kept !== "") return kept;
  const cut = t.slice(0, FIX_POINT_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The fix slide of a lesson, from its `## Fix` step: the first paragraph is the lead (a closing ":",
 * a lead-in to code the slide doesn't show, becomes "."), and the first list after it, unless a
 * bold-led paragraph comes first (the part on the naive fix), gives the points. Code fences, later
 * paragraphs and the diff's own line are left out: the diff is beside it.
 */
export function fixSlide(variant: Variant): FixSlide {
  const fix = variant.steps.find((s) => s.name === "Fix");
  let leadText = "";
  const points: string[] = [];
  for (const t of lexer.lexer(fix?.markdown ?? "")) {
    if (t.type === "paragraph") {
      const tokens = (t as Tokens.Paragraph).tokens;
      if (leadText === "") {
        leadText = collapse(withCode(tokens));
        continue;
      }
      if (tokens[0]?.type === "strong") break;
    } else if (t.type === "list" && leadText !== "") {
      for (const item of (t as Tokens.List).items) {
        const text = collapse(withCode(item.tokens));
        if (text !== "" && points.length < FIX_POINTS_MAX) points.push(fixPoint(text));
      }
      break;
    }
  }
  if (leadText === "") return { title: FIX_TITLE, lead: "", points };
  const own = codeSentences(leadText.replace(/:$/, "."));
  const lead = own.slice(1, 3).join(" ");
  return { title: shortCaption(own[0] ?? "", TITLE_MAX), lead: lead === "" ? "" : shortCaption(lead, CAPTION_MAX), points };
}

/** The recap slide's weakness line: the Recap step's link to the lesson's own CWE entry, its text as plain text. */
export interface RecapCwe {
  text: string;
  href: string;
}

/**
 * The Recap step's first link to `https://cwe.mitre.org/data/definitions/<n>.html`, where `CWE-<n>` is the
 * lesson's `cwe` (its text may wrap over lines). None is a ContentError naming `file` (by default the lesson's id):
 * every lesson's Recap names its weakness. parseVariant calls it for every lesson.
 */
export function recapCwe(variant: Pick<Variant, "meta" | "steps">, file: string = variant.meta.id): RecapCwe {
  const n = /^CWE-(\d+)$/.exec(variant.meta.cwe)?.[1];
  const href = n === undefined ? null : `https://cwe.mitre.org/data/definitions/${n}.html`;
  const recap = variant.steps.find((s) => s.name === "Recap");
  let found: RecapCwe | null = null;
  lexer.walkTokens(lexer.lexer(recap?.markdown ?? ""), (t) => {
    if (found !== null || href === null || t.type !== "link") return;
    const link = t as Tokens.Link;
    if (link.href === href) found = { text: collapse(plain(link.tokens)), href };
  });
  if (found === null) throw new ContentError(file, `the Recap has no link to ${variant.meta.cwe}'s entry (${href ?? "a CWE-<n> id"})`);
  return found;
}

/**
 * `notes-<n>` must name a Demo step that is part of the stage's attack (R10): a note past it would never show.
 * The step's mode decides, as for a highlight.
 */
export function checkNotes(variant: { meta: Pick<Variant["meta"], "notes">; guide: GuideStep[] }, file: string): void {
  const steps = variant.meta.notes?.steps;
  if (steps === undefined) return;
  const found = variant.guide;
  const firstOther = found.findIndex((f) => f.mode !== "vulnerable");
  const attackLength = firstOther < 0 ? found.length : firstOther;
  for (const n of Object.keys(steps).map(Number).sort((a, b) => a - b)) {
    if (n > found.length) throw new ContentError(file, `notes-${n} names a step the Demo doesn't have (it has ${found.length})`);
    if (n > attackLength) throw new ContentError(file, `notes-${n}: step ${n} is not part of the stage's attack`);
  }
}

/** The guide of a parsed lesson (its front matter's guide keys already collected in meta.guide). */
export function guideSteps(variant: Pick<Variant, "meta" | "steps">, file: string): GuideStep[] {
  const demo = demoStep(variant);
  const found = walk(demo.markdown, variant.meta.modes, file);
  // The deck's figures (Markdown's view) and the commands (the line parser's view) must be the same
  // fences in the same order; marked may keep a stray indent inside a fence, so compare trimmed.
  const same = found.length === demo.commands.length && found.every((f, i) => f.where === demo.commands[i]!.where && f.text.trim() === demo.commands[i]!.text.trim());
  if (!same) throw new ContentError(file, "the guide's steps don't match the Demo's commands");
  const keys: Record<number, GuideMeta> = variant.meta.guide ?? {};
  for (const n of Object.keys(keys).map(Number)) {
    if (n > found.length) throw new ContentError(file, `guide-${n} names a step the Demo doesn't have (it has ${found.length})`);
  }
  const copy = variant.meta.copy;
  if (copy !== undefined) {
    if (copy > found.length) throw new ContentError(file, `copy names a step the Demo doesn't have (it has ${found.length})`);
    if (found[copy - 1]!.where !== "victim") throw new ContentError(file, `copy: step ${copy} is a ${found[copy - 1]!.where}, not a victim step`);
  }
  let bots = 0;
  // The stage's attack is the Demo's leading Vulnerable run (attackSteps): a highlight past it is never shown.
  const firstOther = found.findIndex((f) => f.mode !== "vulnerable");
  const attackLength = firstOther < 0 ? found.length : firstOther;
  const ownWhys = Object.values(keys).some((k) => k.why !== undefined);
  return found.map((f, i): GuideStep => {
    const n = i + 1;
    const meta = keys[n] ?? {};
    if ((meta.field !== undefined || meta.submit !== undefined) && f.where !== "victim") {
      throw new ContentError(file, `guide-${n}-${meta.field !== undefined ? "field" : "submit"}: step ${n} is a ${f.where}, not a victim step`);
    }
    if (meta.highlight !== undefined) {
      if (i >= attackLength) throw new ContentError(file, `guide-${n}-highlight: step ${n} is not part of the stage's attack`);
      if (f.where === "victim-bot") throw new ContentError(file, `guide-${n}-highlight: step ${n} is a victim-bot step`);
      if (f.where === "attacker-terminal" && meta.highlight.length > TERMINAL_HIGHLIGHT_MAX) {
        throw new ContentError(file, `guide-${n}-highlight on a terminal step is longer than ${TERMINAL_HIGHLIGHT_MAX} characters`);
      }
    }
    if (meta.submit !== undefined && meta.field === undefined) throw new ContentError(file, `guide-${n}-submit needs guide-${n}-field`);
    if (f.where === "victim" && demo.commands[i]!.text.length > FILL_MAX) throw new ContentError(file, `step ${n}: a victim fence is longer than ${FILL_MAX} characters`);
    // The guide types a victim step into the page: it has to know which field.
    if (f.where === "victim" && meta.field === undefined) throw new ContentError(file, `guide-${n}-field: a victim step must name the field it types into`);
    const caption = meta.caption !== undefined ? shortCaption(meta.caption) : f.prose !== null ? shortCaption(f.prose) : DEFAULT_CAPTION[f.where];
    const captionFrom = meta.caption !== undefined ? "front-matter" : f.prose !== null ? "prose" : "default";
    const { title, lead } = splitNarration(caption, f.prose, captionFrom);
    // A lesson that writes its whys has chosen where none belongs: the fallback is for lessons with none.
    const why = meta.why ?? (!ownWhys && f.after !== null ? whyFromProse(f.after) : "");
    return {
      n,
      where: f.where,
      text: demo.commands[i]!.text,
      figure: i,
      ...(f.where === "victim-bot" ? { botIndex: bots++ } : {}),
      mode: f.mode,
      section: f.section,
      caption,
      captionFrom,
      title,
      lead,
      why,
      ...(meta.field !== undefined ? { field: meta.field } : {}),
      ...(meta.submit !== undefined ? { submit: meta.submit } : {}),
      ...(meta.highlight !== undefined ? { highlight: meta.highlight } : {}),
      ...(meta.wait !== undefined ? { wait: meta.wait } : {}),
    };
  });
}
