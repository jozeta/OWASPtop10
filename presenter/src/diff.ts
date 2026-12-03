import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { diffLines } from "diff";
import type { Mode } from "../../packages/trace/src/types.ts";

export interface DiffLine {
  type: "add" | "del" | "same";
  text: string;
}

/**
 * A line with no code: blank, a comment line (`//`, `#`, `/*`, `*`), PHP's opening tag with at most a
 * comment, or npm's `"//"` key (a package.json's comment). A `#!` shebang is code: in a CGI mode file the
 * interpreter is the fix (A06).
 */
const COMMENT_ONLY = /^\s*(?:$|\/\/|#(?!!)|\/\*|\*|"\/\/"\s*:|<\?php(?:\s*$|\s+(?:\/\/|#|\/\*)))/;

export function isCommentOnly(text: string): boolean {
  return COMMENT_ONLY.test(text);
}

/**
 * The index of the first changed line that is code, not a comment (every mode file starts with its
 * header comment, which always changes); the first change when only comments changed; -1 with none.
 * The fix slide opens its diff there.
 */
export function firstCodeChange(lines: readonly DiffLine[]): number {
  const changed = lines.flatMap((l, i) => (l.type === "same" ? [] : [i]));
  return changed.find((i) => !isCommentOnly(lines[i]!.text)) ?? changed[0] ?? -1;
}

/** The name of a variant's `<mode>.*` source file (the one the diff reads). */
export async function modeFile(dir: string, mode: Mode): Promise<string> {
  const file = (await readdir(dir)).sort().find((f) => f.startsWith(`${mode}.`));
  if (!file) throw new Error(`no ${mode}.* file in ${dir}`);
  return file;
}

async function readMode(dir: string, mode: Mode): Promise<string> {
  return readFile(join(dir, await modeFile(dir, mode)), "utf8");
}

/** Line diff between the `<from>.*` and `<to>.*` files of a variant's source directory. */
export async function diffModes(sourceDir: string, from: Mode, to: Mode): Promise<DiffLine[]> {
  const [a, b] = await Promise.all([readMode(sourceDir, from), readMode(sourceDir, to)]);
  const out: DiffLine[] = [];
  for (const part of diffLines(a, b)) {
    const type = part.added ? "add" : part.removed ? "del" : "same";
    const lines = part.value.split("\n");
    if (lines.at(-1) === "") lines.pop();
    for (const text of lines) out.push({ type, text });
  }
  return out;
}
