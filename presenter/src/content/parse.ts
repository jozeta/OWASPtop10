import { MODES } from "../../../packages/trace/src/types.ts";
import type { Mode } from "../../../packages/trace/src/types.ts";
import { CATEGORIES } from "../catalog/categories.ts";
import type { CategoryId } from "../catalog/categories.ts";

export const STEP_NAMES = ["What", "Demo", "Why", "Fix", "Recap"] as const;
export type StepName = (typeof STEP_NAMES)[number];

export const COMMAND_TARGETS = ["victim", "attacker-terminal", "attacker-web"] as const;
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
  category: CategoryId;
  vulnerability: string;
  title: string;
  target: TargetService;
  entry: string;
  modes: Mode[];
  cwe: string;
  cheatsheet: string;
  source: string;
}

export interface Variant {
  meta: VariantMeta;
  steps: Step[];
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

const REQUIRED_KEYS = ["id", "category", "vulnerability", "title", "target", "entry", "modes", "cwe", "cheatsheet", "source"] as const;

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

function buildMeta(data: Record<string, string>, file: string): VariantMeta {
  for (const key of REQUIRED_KEYS) {
    if (!data[key]) throw new ContentError(file, `missing front matter key "${key}"`);
  }
  const d = data as Record<(typeof REQUIRED_KEYS)[number], string>;
  if (!/^[a-z0-9-]+$/.test(d.id)) throw new ContentError(file, `id "${d.id}" must match /^[a-z0-9-]+$/`);
  if (!CATEGORIES.some((c) => c.id === d.category)) throw new ContentError(file, `unknown category "${d.category}"`);
  if (!TARGET_SERVICES.includes(d.target)) throw new ContentError(file, `unknown target "${d.target}"`);
  const modes = d.modes.split(",").map((m) => m.trim());
  for (const m of modes) {
    if (!(MODES as readonly string[]).includes(m)) throw new ContentError(file, `unknown mode "${m}"`);
  }
  return {
    id: d.id,
    category: d.category as CategoryId,
    vulnerability: d.vulnerability,
    title: d.title,
    target: d.target as TargetService,
    entry: d.entry,
    modes: modes as Mode[],
    cwe: d.cwe,
    cheatsheet: d.cheatsheet,
    source: d.source,
  };
}

interface RawStep {
  heading: string;
  lines: string[];
}

/** Splits the body at `## ` headings that are not inside a fenced code block. */
function splitSteps(lines: string[]): RawStep[] {
  const steps: RawStep[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const f = /^(`{3,}|~{3,})/.exec(line);
    if (fence === null && f) fence = f[1]!;
    else if (fence !== null && f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
    else if (fence === null && line.startsWith("## ")) {
      steps.push({ heading: line.slice(3).trim(), lines: [] });
      continue;
    }
    steps.at(-1)?.lines.push(line);
  }
  return steps;
}

function extractCommands(lines: string[]): Command[] {
  const commands: Command[] = [];
  let fence: string | null = null;
  let where: CommandTarget | null = null;
  let buf: string[] = [];
  for (const line of lines) {
    const f = /^(`{3,}|~{3,})\s*(.*)$/.exec(line);
    if (fence === null) {
      if (f) {
        fence = f[1]!;
        const info = f[2]!.trim();
        where = (COMMAND_TARGETS as readonly string[]).includes(info) ? (info as CommandTarget) : null;
        buf = [];
      }
    } else if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && f[2]!.trim() === "") {
      if (where) commands.push({ where, text: buf.join("\n").replace(/\s+$/, "") });
      fence = null;
      where = null;
    } else buf.push(line);
  }
  return commands;
}

export function parseVariant(source: string, file: string): Variant {
  // Editors on Windows may save a UTF-8 byte order mark; it is not part of the front matter.
  source = source.replace(/^\uFEFF/, "");
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const { data, bodyStart } = parseFrontMatter(lines, file);
  const meta = buildMeta(data, file);
  const raw = splitSteps(lines.slice(bodyStart));
  if (raw.length !== STEP_NAMES.length) {
    throw new ContentError(file, `expected five steps (${STEP_NAMES.join(", ")}), found ${raw.length}`);
  }
  const steps = raw.map((r, i): Step => {
    if (r.heading !== STEP_NAMES[i]) {
      throw new ContentError(file, `steps out of order: expected "## ${STEP_NAMES[i]}" at position ${i + 1}, found "## ${r.heading}"`);
    }
    return { name: STEP_NAMES[i]!, markdown: r.lines.join("\n").trim(), commands: extractCommands(r.lines) };
  });
  return { meta, steps };
}
