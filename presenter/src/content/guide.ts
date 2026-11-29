// The guided presentation's steps: one per command fence of a lesson's Demo step, in the order the
// deck renders them (so step n is always the n-th figure.cmd), each with the mode its section is in
// and a short plain-text caption. Built by parseVariant for every lesson, so a bad guide key or a
// drift between the deck's figures and the commands fails at load.
import { Marked } from "marked";
import type { Token, Tokens } from "marked";
import type { Mode } from "../../../packages/trace/src/types.ts";
import { ContentError, commandTargetOf, demoStep } from "./parse.ts";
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
  /** The stage's why: one or two sentences more (at most 240 characters), or "". */
  why: string;
  /** victim only: the form control's name. */
  field?: string;
  /** victim only: "default" or a submit button's name. */
  submit?: string;
}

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

/** The plain text of inline tokens: Markdown marks and code spans lose their syntax. */
function plain(tokens: readonly Token[] | undefined): string {
  let out = "";
  for (const t of tokens ?? []) {
    const withKids = t as Token & { tokens?: Token[]; text?: string };
    if (t.type === "br") out += " ";
    else if (withKids.tokens && withKids.tokens.length > 0) out += plain(withKids.tokens);
    else if (typeof withKids.text === "string") out += withKids.text;
  }
  return out;
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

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
 * The stage's narration of a step: the caption's first sentence is its title, and the why is the
 * caption's next one or two sentences, or, for a caption from the front matter, the last two of the
 * paragraph before the fence. "" when there is nothing more to say.
 */
export function splitNarration(caption: string, prose: string | null, from: GuideStep["captionFrom"]): { title: string; why: string } {
  const own = sentences(caption);
  const title = shortCaption(own[0] ?? "", TITLE_MAX);
  const more = from === "front-matter" ? (prose === null ? [] : sentences(prose).slice(-2)) : own.slice(1, 3);
  return { title, why: more.length === 0 ? "" : shortCaption(more.join(" "), CAPTION_MAX) };
}

interface Found {
  where: CommandTarget;
  text: string;
  mode: Mode;
  section: string;
  prose: string | null;
}

/** Walks the Demo's blocks in document order: sections from top-level paragraphs, captions from the last paragraph before each fence. */
function walk(markdown: string, modes: readonly Mode[], file: string): Found[] {
  const found: Found[] = [];
  let mode: Mode = "vulnerable";
  let section = "";
  let prose: string | null = null;
  const paragraph = (tokens: Token[] | undefined, topLevel: boolean) => {
    const first = tokens?.[0];
    let rest = tokens ?? [];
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
      if (t.type === "paragraph") paragraph((t as Tokens.Paragraph).tokens, topLevel);
      else if (t.type === "text" && (t as Tokens.Text).tokens) paragraph((t as Tokens.Text).tokens, false);
      else if (t.type === "code") {
        const where = commandTargetOf((t as Tokens.Code).lang ?? "");
        if (where) {
          found.push({ where, text: (t as Tokens.Code).text.replace(/\s+$/, ""), mode, section, prose });
          prose = null;
        }
      } else if (t.type === "list") for (const item of (t as Tokens.List).items) blocks(item.tokens, false);
      else if (t.type === "blockquote") blocks((t as Tokens.Blockquote).tokens, false);
    }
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

/** The guide of a parsed lesson (its front matter's guide keys already collected in meta.guide). */
export function guideSteps(variant: Variant, file: string): GuideStep[] {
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
  return found.map((f, i): GuideStep => {
    const n = i + 1;
    const meta = keys[n] ?? {};
    if ((meta.field !== undefined || meta.submit !== undefined) && f.where !== "victim") {
      throw new ContentError(file, `guide-${n}-${meta.field !== undefined ? "field" : "submit"}: step ${n} is a ${f.where}, not a victim step`);
    }
    if (meta.submit !== undefined && meta.field === undefined) throw new ContentError(file, `guide-${n}-submit needs guide-${n}-field`);
    if (f.where === "victim" && demo.commands[i]!.text.length > FILL_MAX) throw new ContentError(file, `step ${n}: a victim fence is longer than ${FILL_MAX} characters`);
    // The guide types a victim step into the page: it has to know which field.
    if (f.where === "victim" && meta.field === undefined) throw new ContentError(file, `guide-${n}-field: a victim step must name the field it types into`);
    const caption = meta.caption !== undefined ? shortCaption(meta.caption) : f.prose !== null ? shortCaption(f.prose) : DEFAULT_CAPTION[f.where];
    const captionFrom = meta.caption !== undefined ? "front-matter" : f.prose !== null ? "prose" : "default";
    const { title, why } = splitNarration(caption, f.prose, captionFrom);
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
      why,
      ...(meta.field !== undefined ? { field: meta.field } : {}),
      ...(meta.submit !== undefined ? { submit: meta.submit } : {}),
    };
  });
}
