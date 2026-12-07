// The terminal's highlight (guide-<n>-highlight on an attacker-terminal step): the stage reads the pane's
// screen (read-only) and shows a copy with the step's text marked. markRuns finds the last occurrence on one
// screen line (the output sits under the typed command, which may hold the same text) and splits the runs at
// its bounds; renderRuns draws them as spans of the parser's own class names, the marked pieces in one <mark>.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markRuns, renderRuns } from "../../presenter/client/term-highlight.ts";
import { parseAnsi } from "../../presenter/client/ansi.ts";

const ESC = "\u001b";

test("a match inside one run: the run is split at its bounds and only the middle is marked", () => {
  const r = markRuns([{ text: "kali$ ls\nlogin\nreports\nreset\n", classes: [] }], "reports");
  assert.equal(r.found, true);
  assert.deepEqual(r.runs, [
    { text: "kali$ ls\nlogin\n", classes: [] },
    { text: "reports", classes: [], mark: true },
    { text: "\nreset\n", classes: [] },
  ]);
});

test("a match across two runs of different classes: both pieces are marked and keep their classes", () => {
  const runs = parseAnsi(`x ${ESC}[1;31mroot${ESC}[0m:x:0:0 y`);
  const r = markRuns(runs, "root:x");
  assert.equal(r.found, true);
  assert.deepEqual(r.runs, [
    { text: "x ", classes: [] },
    { text: "root", classes: ["ansi-bold", "ansi-fg-1"], mark: true },
    { text: ":x", classes: [], mark: true },
    { text: ":0:0 y", classes: [] },
  ]);
});

test("the last occurrence is marked: the output's, not the typed command's", () => {
  const r = markRuns([{ text: "kali$ echo secret-42\nsecret-42\nkali$ ", classes: [] }], "secret-42");
  assert.equal(r.found, true);
  assert.deepEqual(r.runs, [
    { text: "kali$ echo secret-42\n", classes: [] },
    { text: "secret-42", classes: [], mark: true },
    { text: "\nkali$ ", classes: [] },
  ]);
});

test("a match that would cross a line break is not found, and the runs are unchanged", () => {
  const runs = [{ text: "repo\nrts", classes: [] }];
  assert.deepEqual(markRuns(runs, "reports"), { runs, found: false });
  assert.deepEqual(markRuns(runs, "repo\nrts"), { runs, found: false });
});

test("no match, or an empty text: the runs unchanged, found false", () => {
  const runs = parseAnsi(`a${ESC}[32mb${ESC}[0mc`);
  const copy = structuredClone(runs);
  assert.deepEqual(markRuns(runs, "zzz"), { runs: copy, found: false });
  assert.deepEqual(markRuns(runs, ""), { runs: copy, found: false });
  assert.deepEqual(runs, copy, "the input is never changed");
});

// A small stand-in for the DOM: elements with a tag, a class, text and children.
interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  children: FakeEl[];
  append(...c: FakeEl[]): void;
}
function withFakeDocument<T>(run: () => T): T {
  const g = globalThis as { document?: unknown };
  const before = g.document;
  g.document = {
    createElement(tag: string): FakeEl {
      const el: FakeEl = {
        tagName: tag.toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        append(...c: FakeEl[]) {
          el.children.push(...c);
        },
      };
      return el;
    },
  };
  try {
    return run();
  } finally {
    g.document = before;
  }
}

test("renderRuns: spans with the parser's classes only, the marked pieces inside one mark.stage-term-mark", () => {
  const nodes = withFakeDocument(() => renderRuns([
    { text: "a ", classes: [] },
    { text: "root", classes: ["ansi-bold", "evil-class"], mark: true },
    { text: ":x", classes: ["ansi-fg-1"], mark: true },
    { text: " b", classes: ["onclick"] },
  ])) as unknown as FakeEl[];
  assert.deepEqual(nodes.map((n) => [n.tagName, n.className, n.textContent]), [["SPAN", "", "a "], ["MARK", "stage-term-mark", ""], ["SPAN", "", " b"]]);
  assert.deepEqual(nodes[1]!.children.map((n) => [n.tagName, n.className, n.textContent]), [["SPAN", "ansi-bold", "root"], ["SPAN", "ansi-fg-1", ":x"]]);
});

test("text that looks like markup stays text: < and & reach textContent as they are", () => {
  const r = markRuns([{ text: "out: <img src=x onerror=alert(1)> &amp;\n", classes: [] }], "<img src=x onerror=alert(1)> &amp;");
  assert.equal(r.found, true);
  const nodes = withFakeDocument(() => renderRuns(r.runs)) as unknown as FakeEl[];
  assert.equal(nodes.length, 3);
  assert.equal(nodes[1]!.tagName, "MARK");
  assert.equal(nodes[1]!.children[0]!.textContent, "<img src=x onerror=alert(1)> &amp;");
  assert.equal(nodes[1]!.children[0]!.tagName, "SPAN");
});
