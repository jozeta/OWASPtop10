import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { diffLines } from "diff";
import type { Mode } from "../../packages/trace/src/types.ts";

export interface DiffLine {
  type: "add" | "del" | "same";
  text: string;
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
