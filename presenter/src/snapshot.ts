// The Victim pane's still ("Back shows the step as it was"): the page frame.js serialised at the end of a
// guided step, kept in memory and shown back in a sandboxed frame. The markup comes from a target page,
// which a lesson may have XSS'd, and any script on that page can post its own "snapshot" to the
// presenter, so it is hostile input. The presenter never repairs it: it accepts only the narrow grammar
// frame.js writes (the tags, attributes and style properties below, text with four named entities,
// nothing else) and refuses everything else whole. The stored copy is then served with SNAPSHOT_CSP
// (an opaque origin with no scripts, no requests but data: images) into an `<iframe sandbox="">`; the
// presenter never inserts it into its own page, and never logs it.
import { randomBytes } from "node:crypto";

/** frame.js refuses a bigger page, and so does the presenter: UTF-8 bytes of the markup. */
export const MAX_SNAPSHOT_BYTES = 512 * 1024;
/** How many stills the presenter keeps (a Demo has at most a few dozen steps); the oldest goes first. */
export const MAX_SNAPSHOTS = 48;
const MAX_DEPTH = 512;

export const SNAPSHOT_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'";

/** HTML elements kept as themselves (frame.js's SNAP_TAGS). Links, forms, media and frames are not among them. */
export const SNAPSHOT_TAGS = [
  "div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup", "col",
  "fieldset", "legend", "label", "input", "textarea", "select", "option", "optgroup", "button",
  "header", "footer", "main", "nav", "section", "article", "aside", "figure", "figcaption",
  "pre", "code", "kbd", "samp", "strong", "em", "b", "i", "u", "s", "small", "mark", "sub", "sup",
  "br", "hr", "blockquote", "q", "abbr", "time", "details", "summary", "address", "cite", "del", "ins",
  "output", "progress", "meter", "data", "var", "wbr", "dfn",
] as const;
/** SVG elements kept inside an `<svg>` (frame.js's SNAP_SVG): shapes only, no use, links, scripts or foreign content. */
export const SNAPSHOT_SVG = ["svg", "g", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse"] as const;
/**
 * Attributes kept, in the order frame.js writes them (frame.js's SNAP_ATTRS). No handler, URL, id or class. An
 * input's `value` comes last, outside this list: what a text field held (a masked field only as bullets) or a
 * button's label, never a hidden or other input's value.
 */
export const SNAPSHOT_ATTRS = [
  "style", "type", "placeholder", "colspan", "rowspan", "disabled", "readonly", "multiple", "rows", "cols", "size", "open", "dir", "lang",
  "viewBox", "width", "height", "d", "points", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill-rule", "clip-rule", "transform", "preserveAspectRatio", "xmlns", "opacity", "fill-opacity", "stroke-opacity",
] as const;
/** The style properties frame.js inlines (its SNAP_INHERITED, SNAP_INITIAL and SNAP_SIZED). */
export const SNAPSHOT_PROPS = [
  // inherited
  "color", "font-family", "font-size", "font-weight", "font-style", "font-variant-numeric", "line-height", "letter-spacing", "word-spacing",
  "text-align", "text-transform", "text-indent", "white-space", "word-break", "overflow-wrap", "visibility", "list-style-type", "list-style-position",
  "border-collapse", "border-spacing", "fill", "stroke", "stroke-width",
  // not inherited
  "display", "position", "top", "right", "bottom", "left", "z-index", "float", "clear", "box-sizing", "min-width", "min-height", "max-width", "max-height",
  "margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border-top-style", "border-top-width", "border-top-color", "border-right-style", "border-right-width", "border-right-color",
  "border-bottom-style", "border-bottom-width", "border-bottom-color", "border-left-style", "border-left-width", "border-left-color",
  "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
  "background-color", "background-image", "background-size", "background-position", "background-repeat",
  "overflow-x", "overflow-y", "opacity", "box-shadow", "transform", "text-decoration-line", "text-decoration-style", "text-decoration-color", "text-overflow",
  "vertical-align", "flex-direction", "flex-wrap", "justify-content", "align-items", "align-self", "align-content", "flex-grow", "flex-shrink", "flex-basis", "order",
  "row-gap", "column-gap", "grid-template-columns", "grid-template-rows", "grid-column-start", "grid-column-end", "grid-row-start", "grid-row-end", "grid-auto-flow",
  "object-fit", "table-layout", "appearance",
  // sizes
  "width", "height",
] as const;

const TAGS = new Set<string>(SNAPSHOT_TAGS);
const SVG = new Set<string>(SNAPSHOT_SVG);
const ATTR_ORDER = new Map<string, number>(SNAPSHOT_ATTRS.map((a, i) => [a, i]));
const PROPS = new Set<string>(SNAPSHOT_PROPS);
const VOID = new Set(["br", "hr", "input", "col", "wbr"]);
/** The input types whose value a still shows (an input with no type is a text field). */
const VALUE_TYPES = new Set(["text", "search", "url", "email", "tel", "number", "password", "submit", "button", "reset"]);
/** SVG paint attributes: a value is a colour, never a url(#…) or other reference. */
const PAINT = new Set(["fill", "stroke"]);

/**
 * The snapshot's own stylesheet: every HTML element starts from nothing (`all: unset`), so the inlined
 * computed values are the whole of its look; SVG shapes keep their geometry attributes.
 */
const RESET = ":not(svg *){all:unset}head,style,title{display:none}";

// Text: no markup characters, and & only as one of the four entities frame.js writes.
const ENTITY = /&(?!(?:amp|lt|gt|quot);)/;
// C0 controls but tab, line feed and carriage return; DEL.
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
// Anything in a style value that could load, import, run or escape: refused even though the CSP blocks it too.
const STYLE_BAD = /url\s*\(|image-set|image\s*\(|cross-fade|element\s*\(|src\s*\(|attr\s*\(|expression|binding|behavior|javascript|@|\\|\/\*|[{}]/i;
const DECLARATION = /([a-z-]+):([^;]*);/y;
const ATTRIBUTE = / ([A-Za-z][A-Za-z0-9-]*)="([^"<>]*)"/y;
const TOKEN = /<\/([A-Za-z][A-Za-z0-9]*)>|<([A-Za-z][A-Za-z0-9]*)((?: [A-Za-z][A-Za-z0-9-]*="[^"<>]*")*)>|([^<>]+)/y;

const decode = (v: string) => v.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function styleOk(value: string): boolean {
  const v = decode(value);
  if (STYLE_BAD.test(v) || /["<>]/.test(v.replace(/"[^"\\]*"/g, ""))) return false;
  DECLARATION.lastIndex = 0;
  let at = 0;
  while (at < v.length) {
    DECLARATION.lastIndex = at;
    const m = DECLARATION.exec(v);
    if (!m || !PROPS.has(m[1]!)) return false;
    at = DECLARATION.lastIndex;
  }
  return true;
}

/** The attributes of one start tag, or null unless every one is allowed, in frame.js's order, once each. */
function attrsOk(tag: string, raw: string): boolean {
  let last = -1;
  let type: string | null = null;
  let sawValue = false;
  let at = 0;
  while (at < raw.length) {
    ATTRIBUTE.lastIndex = at;
    const m = ATTRIBUTE.exec(raw);
    if (!m) return false;
    at = ATTRIBUTE.lastIndex;
    const [, name, value] = m as unknown as [string, string, string];
    if (ENTITY.test(value) || CONTROL.test(value)) return false;
    if (sawValue) return false; // value is always the last attribute
    if (name === "value") {
      // An input's value only on a text field or a button (no type is a text field), after its type.
      if (tag !== "input" || (type !== null && !VALUE_TYPES.has(type))) return false;
      sawValue = true;
      continue;
    }
    const order = ATTR_ORDER.get(name);
    if (order === undefined || order <= last) return false;
    last = order;
    if (name === "type") type = value.toLowerCase();
    if (name === "style" && !styleOk(value)) return false;
    if (PAINT.has(name) && STYLE_BAD.test(decode(value))) return false;
  }
  return true;
}

/**
 * The document to serve for `markup`, or null unless it is exactly frame.js's form:
 * `<html …><head></head><body …>…</body></html>`, with allowed tags properly nested, allowed
 * attributes, and at most MAX_SNAPSHOT_BYTES. The presenter's own head replaces the empty one.
 */
export function snapshotDocument(markup: unknown): string | null {
  if (typeof markup !== "string" || Buffer.byteLength(markup, "utf8") > MAX_SNAPSHOT_BYTES) return null;
  const head = /^<html((?: [A-Za-z][A-Za-z0-9-]*="[^"<>]*")*)><head><\/head>/.exec(markup);
  if (!head || !attrsOk("html", head[1]!) || !markup.endsWith("</body></html>")) return null;
  const body = markup.slice(head[0].length, markup.length - "</html>".length);
  const stack: string[] = [];
  let svgDepth = 0;
  let at = 0;
  while (at < body.length) {
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(body);
    if (!m) return null;
    at = TOKEN.lastIndex;
    const [, close, open, attrs, text] = m;
    if (text !== undefined) {
      // Text only inside <body>; a textarea's is its typed text (escaped, so it can't close the textarea).
      if (stack.length === 0 || ENTITY.test(text) || CONTROL.test(text)) return null;
      continue;
    }
    if (open !== undefined) {
      // A textarea holds text only: its content is raw text to the parser.
      if (stack.at(-1) === "textarea") return null;
      if (stack.length === 0) {
        if (open !== "body" || at - m[0].length !== 0) return null;
      } else if (svgDepth > 0) {
        if (!SVG.has(open) || open === "svg") return null;
      } else if (!TAGS.has(open) && open !== "svg") return null;
      if (!attrsOk(open, attrs ?? "")) return null;
      if (VOID.has(open) && svgDepth === 0) continue;
      if (stack.length >= MAX_DEPTH) return null;
      stack.push(open);
      if (open === "svg" || svgDepth > 0) svgDepth += 1;
      continue;
    }
    if (stack.at(-1) !== close) return null;
    stack.pop();
    if (svgDepth > 0) svgDepth -= 1;
    // </body> ends the markup: nothing may follow it.
    if (stack.length === 0 && at !== body.length) return null;
  }
  if (stack.length !== 0 || at === 0) return null;
  return `<!doctype html><html${head[1]}><head><meta charset="utf-8"><title>As it was</title><style>${RESET}</style></head>${body}</html>`;
}

/**
 * The stills in memory, by a random id (24 bytes, base64url: 192 bits, so an id can't be guessed). One per
 * key (a lesson's step): a newer one replaces the older, and past MAX_SNAPSHOTS the oldest goes. Reset clears it.
 */
export class SnapshotStore {
  #docs = new Map<string, { key: string; doc: string }>();
  #byKey = new Map<string, string>();

  put(key: string, doc: string): string {
    const old = this.#byKey.get(key);
    if (old !== undefined) this.#docs.delete(old);
    const id = randomBytes(24).toString("base64url");
    this.#docs.set(id, { key, doc });
    this.#byKey.set(key, id);
    while (this.#docs.size > MAX_SNAPSHOTS) {
      const [oldest, entry] = this.#docs.entries().next().value as [string, { key: string }];
      this.#docs.delete(oldest);
      if (this.#byKey.get(entry.key) === oldest) this.#byKey.delete(entry.key);
    }
    return id;
  }

  get(id: string): string | undefined {
    return this.#docs.get(id)?.doc;
  }

  clear(): void {
    this.#docs.clear();
    this.#byKey.clear();
  }

  /** Drops one page load's stills (keys `<page>#...`); another tab's stay. */
  clearPage(page: string): void {
    for (const [key, id] of this.#byKey) {
      if (key.startsWith(`${page}#`)) {
        this.#byKey.delete(key);
        this.#docs.delete(id);
      }
    }
  }

  get size(): number {
    return this.#docs.size;
  }
}

export const SNAPSHOT_ID = /^[A-Za-z0-9_-]{32}$/;
/** A page's own id for its stills (one per presenter page load), so two tabs keep their own. */
export { PAGE_FORM as SNAPSHOT_PAGE } from "../shared/page-id.ts";

/** What a still's frame shows for an id the presenter no longer has (served like a still, sandboxed). */
export const MISSING_SNAPSHOT =
  '<!doctype html><html><head><meta charset="utf-8"><title>Not available</title><style>body{margin:0;display:grid;place-items:center;height:100vh;font:16px system-ui,sans-serif;color:#555;background:#fff}</style></head><body><p>This still is no longer available.</p></body></html>';
