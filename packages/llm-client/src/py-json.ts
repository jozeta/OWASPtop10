// JSON as Python's json.dumps writes it with its defaults (ensure_ascii, the ", " and ": " separators). The LLM lab's
// prompts were tested in the gate with tool results serialised by Python (ruling G-4), and the model reads that text,
// so a target that sends a tool result to the model writes it this way, never with JSON.stringify.

/** A string as json.dumps quotes it: `"` and `\` escaped, \n \r \t \b \f short, everything else outside ' '..'~' as \uXXXX. */
function quote(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x22) out += '\\"';
    else if (c === 0x5c) out += "\\\\";
    else if (c === 0x0a) out += "\\n";
    else if (c === 0x0d) out += "\\r";
    else if (c === 0x09) out += "\\t";
    else if (c === 0x08) out += "\\b";
    else if (c === 0x0c) out += "\\f";
    // UTF-16 code units, so a character outside the BMP comes out as its surrogate pair, as Python writes it.
    else if (c < 0x20 || c > 0x7e) out += `\\u${c.toString(16).padStart(4, "0")}`;
    else out += s[i];
  }
  return out + '"';
}

/**
 * `value` as Python's `json.dumps(value)` writes it: null, booleans, numbers (non-finite ones as Infinity, -Infinity and
 * NaN), strings, arrays and plain objects (keys in insertion order, an undefined property left out as JSON.stringify
 * does). Anything else throws a TypeError; nothing JSON.parse returns is anything else.
 */
export function pyJson(value: unknown): string {
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") {
    // json.dumps' allow_nan default: JSON.parse reads 1e999 as Infinity, and Python writes it so.
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return value > 0 ? "Infinity" : "-Infinity";
    return String(value);
  }
  if (typeof value === "string") return quote(value);
  if (Array.isArray(value)) return `[${value.map((v) => pyJson(v === undefined ? null : v)).join(", ")}]`;
  if (typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null)) {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(value)) if (v !== undefined) parts.push(`${quote(k)}: ${pyJson(v)}`);
    return `{${parts.join(", ")}}`;
  }
  throw new TypeError(`pyJson: cannot serialise a ${typeof value}`);
}
