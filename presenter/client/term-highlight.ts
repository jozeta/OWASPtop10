// The terminal's highlight (guide-<n>-highlight on an attacker-terminal step): the step's text marked in a
// copy of the pane's screen (the read-only capture, parsed by ansi.ts). The mark is the last occurrence that
// stays on one screen line: the output sits at the bottom, under the typed command, which may hold the same
// text. markRuns is pure (unit-tested in Node); renderRuns draws the runs with createElement, className from
// ANSI_CLASSES only and textContent, so nothing from the pane or the lesson can become markup.
import { ANSI_CLASSES } from "./ansi.ts";
import type { AnsiRun } from "./ansi.ts";

export type MarkedRun = AnsiRun & { mark?: true };

/**
 * Where the output of `command` starts on the screen `all`: just past the last occurrence of the command line,
 * matched with the screen's line breaks left out (capture-pane breaks a long line at the pane's width). 0 when
 * the command is not on the screen: it scrolled off the top, so every visible line came after it.
 */
export function outputStart(all: string, command: string): number {
  if (command === "") return 0;
  let flat = "";
  const at: number[] = [];
  for (let i = 0; i < all.length; i += 1) {
    if (all[i] === "\n") continue;
    flat += all[i];
    at.push(i);
  }
  const k = flat.lastIndexOf(command);
  return k < 0 ? 0 : at[k + command.length - 1]! + 1;
}

/**
 * The runs with the last single-line occurrence of `text` split out and marked; the input is never changed.
 * With the step's `command`, only the output after its last command line counts: neither the typed command
 * nor an earlier command's output can be marked.
 */
export function markRuns(runs: AnsiRun[], text: string, command?: string): { runs: MarkedRun[]; found: boolean } {
  const copy = (): MarkedRun[] => runs.map((r) => ({ text: r.text, classes: [...r.classes] }));
  if (text === "" || text.includes("\n")) return { runs: copy(), found: false };
  const all = runs.map((r) => r.text).join("");
  const from = command === undefined ? 0 : outputStart(all, command);
  const start = all.lastIndexOf(text);
  if (start < from) return { runs: copy(), found: false };
  const end = start + text.length;
  const out: MarkedRun[] = [];
  let at = 0;
  for (const r of runs) {
    const from = at;
    const to = at + r.text.length;
    at = to;
    // The pieces of this run before, inside and after [start, end).
    const cuts = [from, Math.min(Math.max(start, from), to), Math.min(Math.max(end, from), to), to];
    for (let k = 0; k < 3; k += 1) {
      const a = cuts[k]!;
      const b = cuts[k + 1]!;
      if (b <= a) continue;
      const piece: MarkedRun = { text: r.text.slice(a - from, b - from), classes: [...r.classes] };
      if (k === 1) piece.mark = true;
      out.push(piece);
    }
  }
  return { runs: out, found: true };
}

function span(r: AnsiRun): HTMLSpanElement {
  const s = document.createElement("span");
  // Only the parser's own class names (ANSI_CLASSES), never text from the pane.
  s.className = r.classes.filter((c) => ANSI_CLASSES.has(c)).join(" ");
  s.textContent = r.text;
  return s;
}

/** The runs as spans; consecutive marked pieces inside one `<mark class="stage-term-mark">`. */
export function renderRuns(runs: MarkedRun[]): Node[] {
  const nodes: Node[] = [];
  let mark: HTMLElement | null = null;
  for (const r of runs) {
    if (r.mark) {
      if (!mark) {
        mark = document.createElement("mark");
        mark.className = "stage-term-mark";
        nodes.push(mark);
      }
      mark.append(span(r));
    } else {
      mark = null;
      nodes.push(span(r));
    }
  }
  return nodes;
}
