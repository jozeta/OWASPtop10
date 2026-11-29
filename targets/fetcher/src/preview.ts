// A link preview's card from a fetched page: its title, its description meta and the start of its
// visible text, as plain text only (the portal escapes it again when it renders the card). The page is
// the attacker's choice, so the scan is one linear pass: no backtracking regex over the whole page,
// and anything left open (a tag, a comment, a script) drops the rest of the page.
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 300;
const SNIPPET_MAX = 300;
const META_MAX = 2048;
// Elements whose content is never visible text. The title's is the card's title.
const HIDDEN = new Set(["script", "style", "title", "noscript", "template", "textarea"]);

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,8}|#\d{1,8}|[a-z]{1,8});/gi, (whole, ref: string) => {
    if (ref[0] !== "#") return NAMED[ref.toLowerCase()] ?? whole;
    const cp = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    // Not a character (out of range or a lone surrogate): nothing.
    return cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) ? "" : String.fromCodePoint(cp);
  });
}

/** ASCII lower case only, so every index still lines up with the original text. */
const asciiLower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
/** A tag starts with `<` and a letter, `/`, `!` or `?`; any other `<` is text, as in a browser. */
const startsTag = (s: string, at: number) => /[a-zA-Z/!?]/.test(s[at + 1] ?? "");

/** The page in pieces: its visible text, its first title's text, its meta tags. */
function scan(text: string): { visible: string; title?: string; metas: string[] } {
  const lower = asciiLower(text);
  const visible: string[] = [];
  const metas: string[] = [];
  let title: string | undefined;
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) {
      visible.push(text.slice(i));
      break;
    }
    visible.push(text.slice(i, lt));
    if (!startsTag(text, lt)) {
      visible.push("<");
      i = lt + 1;
      continue;
    }
    visible.push(" ");
    if (lower.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const gt = text.indexOf(">", lt + 1);
    if (gt < 0) break;
    const name = /^[a-z][a-z0-9-]*/.exec(lower.slice(lt + 1, Math.min(gt, lt + 33)))?.[0];
    i = gt + 1;
    if (!name) continue; // a closing tag, a doctype or a processing instruction
    if (name === "meta" && gt - lt <= META_MAX) metas.push(text.slice(lt, gt + 1));
    if (!HIDDEN.has(name)) continue;
    const close = lower.indexOf(`</${name}`, i);
    if (close < 0) break;
    if (name === "title" && title === undefined) title = text.slice(i, close);
    const end = text.indexOf(">", close);
    if (end < 0) break;
    i = end + 1;
  }
  return { visible: visible.join(""), ...(title !== undefined ? { title } : {}), metas };
}

/** Tags in a title or attribute value out (linear: an unclosed tag drops the rest). */
function stripTags(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) return out + s.slice(i);
    out += s.slice(i, lt);
    if (!startsTag(s, lt)) {
      out += "<";
      i = lt + 1;
      continue;
    }
    const gt = s.indexOf(">", lt + 1);
    if (gt < 0) return out;
    out += " ";
    i = gt + 1;
  }
  return out;
}

/** Entities decoded, control characters and runs of white space made one space. */
const clean = (s: string) =>
  decode(s)
    // Decoded text may spell a tag (&lt;script&gt;): no < or > is ever kept, so no field carries markup.
    .replace(/[<>]/g, " ")
    // eslint-disable-next-line no-control-regex -- the point is to remove control characters
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const cap = (s: string, max: number) => [...s].slice(0, max).join("").trimEnd();

/** The attributes of one (length-capped) tag, names lower-cased. */
function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.replace(/^<\s*[a-z]+/i, "").matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

export function extractPreview(html: Buffer, host: string): { title: string; description: string; snippet: string } {
  const { visible, title, metas } = scan(html.toString("utf8"));
  let description = "";
  for (const meta of metas) {
    const a = attributes(meta);
    if (a["name"]?.toLowerCase() === "description") {
      description = cap(clean(a["content"] ?? ""), DESCRIPTION_MAX);
      break;
    }
  }
  return {
    title: cap(clean(stripTags(title ?? "")), TITLE_MAX) || host,
    description,
    snippet: cap(clean(visible), SNIPPET_MAX),
  };
}
