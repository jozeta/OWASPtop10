// The terminal's still (Back on a terminal step): the text of tmux's `capture-pane -p -e` as runs of
// plain text with class names. Only SGR (colours and bold, dim, italic, underline, inverse) is read; every
// other escape sequence (cursor moves, OSC titles and hyperlinks, DCS and the like) and every other
// control character is dropped. The output is text and class names from ANSI_CLASSES only, and the
// caller writes it with textContent and className (terminal-still.ts), so it can carry no markup or link.
// Pure, so it is unit-tested in Node.

export interface AnsiRun {
  text: string;
  classes: string[];
}

/** The text kept: the last this many characters (a full pane with colours is a few KiB). */
export const MAX_ANSI_TEXT = 64 * 1024;
/** A CSI sequence's parameters past this many characters are not read (the sequence is still dropped). */
const MAX_PARAMS = 64;

type Colour = number | "fg" | "bg" | null;

const STYLES = ["bold", "dim", "italic", "underline"] as const;
export const ANSI_CLASSES: ReadonlySet<string> = new Set([
  ...STYLES.map((s) => `ansi-${s}`),
  ...Array.from({ length: 16 }, (_, i) => [`ansi-fg-${i}`, `ansi-bg-${i}`]).flat(),
  "ansi-fg-bg",
  "ansi-bg-fg",
]);

// xterm's sixteen colours, for mapping 256-colour and true-colour codes to the nearest of them.
const XTERM: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [205, 0, 0], [0, 205, 0], [205, 205, 0], [0, 0, 238], [205, 0, 205], [0, 205, 205], [229, 229, 229],
  [127, 127, 127], [255, 0, 0], [0, 255, 0], [255, 255, 0], [92, 92, 255], [255, 0, 255], [0, 255, 255], [255, 255, 255],
];

function nearest(r: number, g: number, b: number): number {
  let best = 0;
  let bestD = Infinity;
  XTERM.forEach(([R, G, B], i) => {
    const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** A 256-colour index as the nearest of the sixteen. */
function from256(n: number): number {
  if (n < 16) return n;
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return nearest(v, v, v);
  }
  const c = n - 16;
  const level = (x: number) => (x === 0 ? 0 : 55 + x * 40);
  return nearest(level(Math.floor(c / 36)), level(Math.floor(c / 6) % 6), level(c % 6));
}

const byte = (v: number | undefined) => v !== undefined && Number.isInteger(v) && v >= 0 && v <= 255;

interface Pen {
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
  fg: number | null;
  bg: number | null;
}

const blank = (): Pen => ({ bold: false, dim: false, italic: false, underline: false, inverse: false, fg: null, bg: null });

/** One SGR sequence's parameters applied to the pen. Unknown or malformed codes change nothing more. */
function applySgr(pen: Pen, params: string): void {
  const codes = params === "" ? [0] : params.split(/[;:]/).map((p) => (p === "" ? 0 : Number(p)));
  for (let i = 0; i < codes.length; i += 1) {
    const c = codes[i]!;
    if (c === 0) Object.assign(pen, blank());
    else if (c === 1) pen.bold = true;
    else if (c === 2) pen.dim = true;
    else if (c === 3) pen.italic = true;
    else if (c === 4) pen.underline = true;
    else if (c === 7) pen.inverse = true;
    else if (c === 22) pen.bold = pen.dim = false;
    else if (c === 23) pen.italic = false;
    else if (c === 24) pen.underline = false;
    else if (c === 27) pen.inverse = false;
    else if (c >= 30 && c <= 37) pen.fg = c - 30;
    else if (c >= 90 && c <= 97) pen.fg = c - 90 + 8;
    else if (c === 39) pen.fg = null;
    else if (c >= 40 && c <= 47) pen.bg = c - 40;
    else if (c >= 100 && c <= 107) pen.bg = c - 100 + 8;
    else if (c === 49) pen.bg = null;
    else if (c === 38 || c === 48) {
      const mode = codes[i + 1];
      let colour: number | null = null;
      if (mode === 5 && byte(codes[i + 2])) {
        colour = from256(codes[i + 2]!);
        i += 2;
      } else if (mode === 2 && byte(codes[i + 2]) && byte(codes[i + 3]) && byte(codes[i + 4])) {
        colour = nearest(codes[i + 2]!, codes[i + 3]!, codes[i + 4]!);
        i += 4;
      } else {
        // Malformed: the rest of this sequence is not read.
        return;
      }
      if (c === 38) pen.fg = colour;
      else pen.bg = colour;
    }
  }
}

function classesOf(pen: Pen): string[] {
  const out: string[] = STYLES.filter((s) => pen[s]).map((s) => `ansi-${s}`);
  let fg: Colour = pen.fg;
  let bg: Colour = pen.bg;
  if (pen.inverse) [fg, bg] = [pen.bg ?? "bg", pen.fg ?? "fg"];
  if (fg !== null) out.push(`ansi-fg-${fg}`);
  if (bg !== null) out.push(`ansi-bg-${bg}`);
  return out;
}

const ESC = 0x1b;
const BEL = 0x07;

/** The index just past a string sequence's terminator (BEL, ESC \ or C1 ST), or the end when it never ends. */
function stringEnd(s: string, from: number): number {
  for (let j = from; j < s.length; j += 1) {
    const c = s.charCodeAt(j);
    if (c === BEL || c === 0x9c) return j + 1;
    if (c === ESC && s.charCodeAt(j + 1) === 0x5c) return j + 2;
  }
  return s.length;
}

/** The index just past a CSI sequence's final byte (0x40–0x7e), and its parameters (empty past MAX_PARAMS). */
function csiEnd(s: string, from: number): { end: number; final: string; params: string } {
  for (let j = from; j < s.length; j += 1) {
    const c = s.charCodeAt(j);
    if (c >= 0x40 && c <= 0x7e) {
      const params = j - from <= MAX_PARAMS ? s.slice(from, j) : "?";
      return { end: j + 1, final: s[j]!, params };
    }
    // Anything that can't be in a CSI sequence ends it there, unread.
    if (c < 0x20 || c > 0x3f) return { end: j, final: "", params: "" };
  }
  return { end: s.length, final: "", params: "" };
}

/** At most this much input is read (its tail): the presenter passes on at most 64 KiB anyway. */
const MAX_INPUT = 1024 * 1024;

/** The runs of `input`, at most MAX_ANSI_TEXT characters of text in all (the last ones). */
export function parseAnsi(input: string): AnsiRun[] {
  const runs = parseRuns(input.length > MAX_INPUT ? input.slice(-MAX_INPUT) : input);
  let total = runs.reduce((n, r) => n + r.text.length, 0);
  while (total > MAX_ANSI_TEXT && runs.length > 0) {
    const first = runs[0]!;
    const over = total - MAX_ANSI_TEXT;
    if (first.text.length <= over) {
      runs.shift();
      total -= first.text.length;
    } else {
      first.text = first.text.slice(over);
      total -= over;
    }
  }
  return runs;
}

function parseRuns(s: string): AnsiRun[] {
  const runs: AnsiRun[] = [];
  const pen = blank();
  let text = "";
  let current: string[] = [];
  const flush = () => {
    if (text === "") return;
    const last = runs.at(-1);
    if (last && last.classes.join(" ") === current.join(" ")) last.text += text;
    else runs.push({ text, classes: current });
    text = "";
  };
  const restyle = () => {
    const next = classesOf(pen);
    if (next.join(" ") !== current.join(" ")) {
      flush();
      current = next;
    }
  };
  let i = 0;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (c === ESC || (c >= 0x80 && c <= 0x9f)) {
      // An escape sequence, ESC-introduced or as its C1 control.
      const kind = c === ESC ? s.charCodeAt(i + 1) : c - 0x40;
      const at = c === ESC ? i + 2 : i + 1;
      if (c === ESC && i + 1 >= s.length) break;
      if (kind === 0x5b) {
        // CSI: only SGR (final "m") is read.
        const csi = csiEnd(s, at);
        if (csi.final === "m" && /^[\d;:]*$/.test(csi.params)) {
          applySgr(pen, csi.params);
          restyle();
        }
        i = csi.end;
      } else if (kind === 0x5d || kind === 0x50 || kind === 0x58 || kind === 0x5e || kind === 0x5f) {
        // OSC, DCS, SOS, PM, APC: a string up to its terminator, all dropped.
        i = stringEnd(s, at);
      } else if (c === ESC) {
        // A two-byte escape; an intermediate byte (ESC ( B) takes one more.
        const next = s.charCodeAt(i + 1);
        i += next >= 0x20 && next <= 0x2f ? 3 : 2;
      } else {
        i += 1; // another C1 control
      }
      continue;
    }
    if ((c < 0x20 && c !== 0x0a && c !== 0x09) || c === 0x7f) {
      i += 1;
      continue;
    }
    text += s[i];
    i += 1;
  }
  flush();
  return runs;
}
