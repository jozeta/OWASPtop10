// The terminal's still (Back on a terminal step): tmux's `capture-pane -p -e` text, turned into runs
// of plain text with class names for their SGR colours. Nothing else of an escape sequence survives:
// the result is only text and class names from a fixed set, so it can't carry markup or a link.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ANSI_CLASSES, MAX_ANSI_TEXT, parseAnsi } from "../../presenter/client/ansi.ts";

const ESC = "\u001b";
const plain = (runs: { text: string }[]) => runs.map((r) => r.text).join("");

test("plain text is one run with no classes; tabs and line breaks stay", () => {
  assert.deepEqual(parseAnsi("kali$ id\n\tuid=1000"), [{ text: "kali$ id\n\tuid=1000", classes: [] }]);
  assert.deepEqual(parseAnsi(""), []);
});

test("SGR colours and styles become classes, and reset ends them", () => {
  const runs = parseAnsi(`${ESC}[1;31mroot${ESC}[0m:${ESC}[34m~${ESC}[39m$ ${ESC}[4;92;44mx${ESC}[24;49my${ESC}[m z`);
  assert.deepEqual(runs, [
    { text: "root", classes: ["ansi-bold", "ansi-fg-1"] },
    { text: ":", classes: [] },
    { text: "~", classes: ["ansi-fg-4"] },
    { text: "$ ", classes: [] },
    { text: "x", classes: ["ansi-underline", "ansi-fg-10", "ansi-bg-4"] },
    { text: "y", classes: ["ansi-fg-10"] },
    { text: " z", classes: [] },
  ]);
});

test("256 colours and true colour map to the nearest of the sixteen", () => {
  // A and B are both bright red, so they are one run.
  assert.deepEqual(parseAnsi(`${ESC}[38;5;9mA${ESC}[38;5;196mB${ESC}[38;2;0;0;255mC${ESC}[48;5;232mD`), [
    { text: "AB", classes: ["ansi-fg-9"] },
    { text: "C", classes: ["ansi-fg-4"] },
    { text: "D", classes: ["ansi-fg-4", "ansi-bg-0"] },
  ]);
});

test("inverse swaps the colours, defaults included; dim and italic are classes too", () => {
  assert.deepEqual(parseAnsi(`${ESC}[7ma${ESC}[31mb${ESC}[27;2;3mc`).map((r) => r.classes), [["ansi-fg-bg", "ansi-bg-fg"], ["ansi-fg-bg", "ansi-bg-1"], ["ansi-dim", "ansi-italic", "ansi-fg-1"]]);
});

test("hostile input: every other escape sequence and control character is dropped, never shown", () => {
  const hostile = [
    `${ESC}]0;evil title${ESC}\\`, // OSC with ST
    `${ESC}]8;;https://evil.example/${"\u0007"}link${ESC}]8;;${"\u0007"}`, // OSC 8 hyperlink
    `${ESC}]52;c;ZXZpbA==\u0007`, // OSC 52 clipboard
    `${ESC}P1;2|secret${ESC}\\`, // DCS
    `${ESC}_apc${ESC}\\`,
    `${ESC}^pm${ESC}\\`,
    `${ESC}X sos ${ESC}\\`,
    `${ESC}[2J${ESC}[H${ESC}[?1049h${ESC}[6n`, // CSI, not SGR
    `${ESC}[38;5m${ESC}[38;2;1m${ESC}[999999999999999999999m`, // malformed SGR
    `${ESC}c${ESC}7${ESC}8${ESC}(B`, // two- and three-byte escapes
    "\u009b31m\u009d0;x\u0007", // C1 CSI and OSC
    "\u0000\u0001\u0007\u0008\r\u007f",
    ESC,
  ];
  for (const h of hostile) {
    const runs = parseAnsi(`a${h}b`);
    const text = plain(runs);
    // eslint-disable-next-line no-control-regex -- the point is that no control character is left
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text), JSON.stringify(h));
    assert.ok(!/evil|secret|apc|pm|sos|ZXZp/.test(text), `${JSON.stringify(h)} -> ${JSON.stringify(text)}`);
    for (const r of runs) for (const c of r.classes) assert.ok(ANSI_CLASSES.has(c), c);
  }
  assert.equal(plain(parseAnsi(`a${ESC}]0;never ends`)), "a", "an unterminated OSC swallows the rest");
  assert.equal(plain(parseAnsi(`<img src=x onerror=alert(1)>`)), "<img src=x onerror=alert(1)>", "markup is just text");
});

test("huge input is cut to the last MAX_ANSI_TEXT characters, quickly", () => {
  const huge = `${ESC}[31m${"x".repeat(MAX_ANSI_TEXT * 4)}tail`;
  const started = performance.now();
  const runs = parseAnsi(huge);
  assert.ok(performance.now() - started < 1000);
  const text = plain(runs);
  assert.ok(text.length <= MAX_ANSI_TEXT);
  assert.ok(text.endsWith("tail"));
  const params = parseAnsi(`${ESC}[${"1;".repeat(100_000)}31mx`);
  assert.equal(plain(params), "x");
  const many = parseAnsi(`${`${ESC}[31ma${ESC}[32mb`.repeat(20_000)}`);
  assert.ok(plain(many).length <= MAX_ANSI_TEXT);
});
