// frame.js's `nordvik:highlight` (the guided stage marks the result the room should notice): only the parent
// at the presenter's exact origin may ask, the text is bounded and plain, and the page wraps the first visible
// match, within one text node, in one <mark> made with createElement and textContent. Here frame.js runs in
// node:vm on a small fake DOM, so every node the page creates is counted: text that looks like markup stays text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../../targets/shop/src/public/frame.js", import.meta.url), "utf8");
const PRESENTER = "http://127.0.0.1:8080";

type Rect = { x: number; y: number; width: number; height: number };

class FakeText {
  nodeType = 3;
  parentNode: FakeEl | null = null;
  childNodes: never[] = [];
  data: string;
  constructor(data: string) {
    this.data = data;
  }
  get textContent(): string {
    return this.data;
  }
}

type Kid = FakeEl | FakeText;

class FakeEl {
  nodeType = 1;
  parentNode: FakeEl | null = null;
  childNodes: Kid[] = [];
  className = "";
  props: Record<string, string> = {};
  animations: unknown[] = [];
  scrolledIntoView = 0;
  value = "";
  attrs: Record<string, string> = {};
  /** No client rects: display none (or not rendered). */
  rendered = true;
  box: Rect = { x: 10, y: 20, width: 100, height: 18 };
  style = { setProperty: (p: string, v: string) => (this.props[p] = v) };
  classList = { contains: (c: string) => this.className.split(/\s+/).includes(c) };
  localName: string;
  constructor(localName: string, kids: Kid[] = [], props: Record<string, string> = {}) {
    this.localName = localName;
    for (const k of kids) this.appendChild(k);
    Object.assign(this.props, props);
  }
  get tagName(): string {
    return this.localName.toUpperCase();
  }
  get textContent(): string {
    return this.childNodes.map((k) => k.textContent).join("");
  }
  set textContent(t: string) {
    for (const k of this.childNodes) k.parentNode = null;
    this.childNodes = [];
    this.appendChild(new FakeText(String(t)));
  }
  appendChild(k: Kid): Kid {
    k.parentNode = this;
    this.childNodes.push(k);
    return k;
  }
  insertBefore(k: Kid, ref: Kid | null): Kid {
    const at = ref === null ? this.childNodes.length : this.childNodes.indexOf(ref);
    assert.ok(at >= 0, "insertBefore: ref is a child");
    k.parentNode = this;
    this.childNodes.splice(at, 0, k);
    return k;
  }
  removeChild(k: Kid): Kid {
    const at = this.childNodes.indexOf(k);
    assert.ok(at >= 0, "removeChild: a child");
    this.childNodes.splice(at, 1);
    k.parentNode = null;
    return k;
  }
  replaceChild(k: Kid, old: Kid): Kid {
    const at = this.childNodes.indexOf(old);
    assert.ok(at >= 0, "replaceChild: a child");
    this.childNodes[at] = k;
    k.parentNode = this;
    old.parentNode = null;
    return old;
  }
  normalize(): void {
    const out: Kid[] = [];
    for (const k of this.childNodes) {
      const last = out.at(-1);
      if (k instanceof FakeText && k.data === "") continue;
      if (k instanceof FakeText && last instanceof FakeText) last.data += k.data;
      else out.push(k);
      if (k instanceof FakeEl) k.normalize();
    }
    this.childNodes = out;
  }
  getClientRects(): unknown[] {
    return this.rendered ? [this.box] : [];
  }
  getBoundingClientRect(): Rect {
    return this.box;
  }
  animate(frames: unknown, opts: unknown): unknown {
    this.animations.push({ frames, opts });
    return {};
  }
  scrollIntoView(): void {
    this.scrolledIntoView += 1;
  }
  getAttribute(n: string): string | null {
    return this.attrs[n] ?? null;
  }
  getAttributeNames(): string[] {
    return Object.keys(this.attrs);
  }
}

const t = (s: string) => new FakeText(s);
const el = (name: string, kids: Kid[] = [], props: Record<string, string> = {}) => new FakeEl(name, kids, props);

interface Opts {
  presenterOrigin?: string;
  reduced?: boolean;
  /** Where createElement's elements are drawn (the mark). */
  markBox?: Rect;
  innerHeight?: number;
}

function page(body: FakeEl, o: Opts = {}) {
  const sent: { msg: Record<string, unknown>; origin: string }[] = [];
  const parent = { postMessage: (msg: Record<string, unknown>, origin: string) => sent.push({ msg: JSON.parse(JSON.stringify(msg)) as Record<string, unknown>, origin }) };
  const sibling = { postMessage: () => undefined };
  let handler: ((e: unknown) => void) | null = null;
  const created: FakeEl[] = [];
  const texts: FakeText[] = [];
  const scrolls: unknown[] = [];
  const root = el("html", [el("head"), body], { display: "block" });
  root.attrs["lang"] = "en";
  const window = {
    parent,
    innerHeight: o.innerHeight ?? 600,
    scrollY: 0,
    addEventListener: (_t: string, h: (e: unknown) => void) => (handler = h),
    matchMedia: (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" && o.reduced === true }),
    scrollTo: (arg: unknown) => scrolls.push(JSON.parse(JSON.stringify(arg))),
  };
  const document = {
    documentElement: Object.assign(root, { dataset: { presenterOrigin: o.presenterOrigin ?? PRESENTER } }),
    body,
    getElementsByName: () => [],
    createElement: (name: string) => {
      const e = el(name);
      if (o.markBox) e.box = o.markBox;
      created.push(e);
      return e;
    },
    createTextNode: (s: string) => {
      const n = t(s);
      texts.push(n);
      return n;
    },
  };
  // Computed style: an element's own value, inherited for visibility and color.
  const getComputedStyle = (n: FakeEl) => ({
    getPropertyValue: (p: string) => {
      if (p !== "visibility" && p !== "color") return n.props[p] ?? "";
      for (let at: FakeEl | null = n; at; at = at.parentNode) if (at.props[p] !== undefined) return at.props[p]!;
      return p === "visibility" ? "visible" : "";
    },
  });
  const context = vm.createContext({ window, document, location: { href: "http://127.0.0.1:8081/v/x/vulnerable/search" }, getComputedStyle, TextEncoder, Event: class {}, setTimeout, clearTimeout });
  vm.runInContext(SOURCE, context);
  const post = (data: unknown, from: { origin?: string; source?: unknown } = {}) => handler!({ data, origin: from.origin ?? PRESENTER, source: from.source ?? parent });
  const answers = () => sent.slice(1).map((s) => s.msg);
  return { sent, post, sibling, answers, created, texts, scrolls, root };
}

const hl = (text: unknown, id: unknown = "h-1") => ({ type: "nordvik:highlight", id, text });
const marks = (n: FakeEl): FakeEl[] => n.childNodes.flatMap((k) => (k instanceof FakeEl ? [...(k.localName === "mark" ? [k] : []), ...marks(k)] : []));
/** The tree as text, to compare before and after. */
const shape = (n: Kid): string => (n instanceof FakeText ? JSON.stringify(n.data) : `<${n.localName}>${n.childNodes.map(shape).join("")}</${n.localName}>`);

function resultsPage() {
  const hidden = el("p", [t("Version 8.4.8 hidden")], { visibility: "hidden" });
  const gone = el("div", [t("Version 8.4.8 gone")]);
  gone.rendered = false;
  const cell = el("td", [t("Name: 8.4.8-mysql, the server")]);
  const later = el("td", [t("Again 8.4.8")]);
  const body = el("body", [
    el("script", [t("var v = '8.4.8';")]),
    el("textarea", [t("8.4.8")]),
    el("select", [el("option", [t("8.4.8")])]),
    hidden,
    gone,
    el("table", [el("tr", [cell, later])]),
  ]);
  return { body, cell, later };
}

test("the first visible match is wrapped in one mark: script, textarea, option, a hidden and an unrendered element are skipped", () => {
  const { body, cell, later } = resultsPage();
  const p = page(body, { markBox: { x: 40, y: 100, width: 42, height: 18 } });
  p.post(hl("8.4."));
  assert.deepEqual(p.answers(), [{ type: "nordvik:highlighted", id: "h-1", rect: { x: 40, y: 100, width: 42, height: 18 } }]);
  assert.equal(p.sent[1]!.origin, PRESENTER, "to the presenter's exact origin");
  assert.deepEqual(cell.childNodes.map(shape), ['"Name: "', '<mark>"8.4."</mark>', '"8-mysql, the server"']);
  assert.equal(marks(body).length, 1);
  assert.equal(shape(later), '<td>"Again 8.4.8"</td>');
  const [mark] = p.created;
  assert.equal(p.created.length, 1);
  assert.equal(mark!.localName, "mark");
  assert.equal(mark!.className, "nordvik-highlight");
  assert.equal(mark!.props["background-color"], "#ffe58a");
  assert.equal(mark!.props["color"], "inherit");
  assert.equal(mark!.props["border-radius"], "3px");
  assert.equal(mark!.props["box-shadow"], "0 0 0 3px #ffe58a");
  assert.equal(mark!.animations.length, 1, "a pulse");
  assert.equal((mark!.animations[0] as { opts: { duration: number } }).opts.duration, 900);
  assert.deepEqual(p.scrolls, [], "in view: no scroll");
});

test("a visible text node that is exactly the text (trimmed) wins over an earlier match inside a longer one", () => {
  // The basket: the blanket's price "1 290 SEK" holds "90 SEK", but the total is its own node, "90 SEK".
  const price = el("td", [t("1 290 SEK")]);
  const hiddenTotal = el("strong", [t("90 SEK")], { visibility: "hidden" });
  const total = el("strong", [t(" 90 SEK\n")]);
  const later = el("strong", [t("90 SEK")]);
  const body = el("body", [el("table", [el("tr", [price])]), el("p", [hiddenTotal]), el("p", [t("Total "), total]), el("p", [later])]);
  const p = page(body);
  p.post(hl("90 SEK"));
  assert.equal(p.answers()[0]!["type"], "nordvik:highlighted");
  assert.equal(shape(price), '<td>"1 290 SEK"</td>', "the longer node is passed over");
  assert.deepEqual(total.childNodes.map(shape), ['" "', '<mark>"90 SEK"</mark>', '"\\n"']);
  assert.equal(shape(later), '<strong>"90 SEK"</strong>', "the first exact node only");
  assert.equal(marks(body).length, 1);
  // With no exact node, the first visible match inside a longer node is still marked.
  const only = el("td", [t("1 290 SEK")]);
  const q = page(el("body", [el("p", [only])]));
  q.post(hl("90 SEK"));
  assert.deepEqual(only.childNodes.map(shape), ['"1 2"', '<mark>"90 SEK"</mark>']);
});

test("markup-looking text stays text: the mark holds it as text, and the only element made is the mark", () => {
  const payload = "<img src=x onerror=alert(1)>";
  const cell = el("td", [t(`Review: ${payload} (posted)`)]);
  const p = page(el("body", [cell]));
  p.post(hl(payload));
  assert.equal(p.answers()[0]!["type"], "nordvik:highlighted");
  assert.deepEqual(p.created.map((e) => e.localName), ["mark"]);
  const mark = p.created[0]!;
  assert.equal(mark.textContent, payload);
  assert.equal(mark.childNodes.length, 1);
  assert.ok(mark.childNodes[0] instanceof FakeText);
  assert.equal(cell.textContent, `Review: ${payload} (posted)`);
});

test("no match: not-found, and the page is unchanged", () => {
  const { body } = resultsPage();
  const p = page(body);
  const before = shape(body);
  p.post(hl("9.0.1"));
  assert.deepEqual(p.answers(), [{ type: "nordvik:highlight-refused", id: "h-1", reason: "not-found" }]);
  assert.equal(shape(body), before);
  assert.deepEqual(p.created, []);
});

test("a second highlight removes the first mark and puts its text back as one text node", () => {
  const cell = el("td", [t("8.4.8 and shop@10.68.0.11")]);
  const p = page(el("body", [cell]));
  p.post(hl("8.4.8"));
  p.post(hl("shop@", "h-2"));
  assert.deepEqual(cell.childNodes.map(shape), ['"8.4.8 and "', '<mark>"shop@"</mark>', '"10.68.0.11"']);
  p.post(hl("8.4.8 and shop", "h-3"));
  assert.deepEqual(cell.childNodes.map(shape), ['<mark>"8.4.8 and shop"</mark>', '"@10.68.0.11"'], "the old mark's text joined its neighbours again");
  assert.deepEqual(p.answers().map((a) => a["type"]), ["nordvik:highlighted", "nordvik:highlighted", "nordvik:highlighted"]);
});

test("a fill removes the mark; a snapshot keeps it and serialises it with its look", () => {
  const cell = el("td", [t("Version 8.4.8")], { display: "table-cell" });
  const body = el("body", [cell]);
  const p = page(body);
  p.post(hl("8.4.8"));
  p.post({ type: "nordvik:snapshot", id: "s-1" });
  const snap = p.answers()[1]!;
  assert.equal(snap["type"], "nordvik:snapshot");
  assert.match(String(snap["html"]), /<mark style="[^"]*background-color:#ffe58a;[^"]*">8\.4\.8<\/mark>/);
  assert.equal(marks(body).length, 1, "the snapshot keeps the mark");
  p.post({ type: "nordvik:fill", id: "f-1", field: "q", value: "x", ms: 0 });
  assert.equal(marks(body).length, 0, "a fill removes it");
  assert.deepEqual(cell.childNodes.map(shape), ['"Version 8.4.8"']);
});

test("only the parent at the presenter's exact origin may ask; a bad id gets no answer", () => {
  const { body } = resultsPage();
  const p = page(body);
  const before = shape(body);
  p.post(hl("8.4."), { origin: "http://127.0.0.1:8091" });
  p.post(hl("8.4."), { source: p.sibling });
  p.post(hl("8.4.", "<bad id>"));
  p.post({ type: "nordvik:highlight", text: "8.4." });
  assert.deepEqual(p.answers(), []);
  assert.equal(shape(body), before);
});

test("a text over 120 characters, empty, not a string or with a control character is bad-message, and nothing changes", () => {
  const { body } = resultsPage();
  const p = page(body);
  const before = shape(body);
  for (const text of ["x".repeat(121), "", 42, null, "8.4.\u0000", "a\nb", "a\u007fb"]) p.post(hl(text));
  assert.deepEqual(p.answers().map((a) => a["reason"]), Array(7).fill("bad-message"));
  assert.equal(shape(body), before);
  p.post(hl("y".repeat(120)));
  assert.equal(p.answers().at(-1)!["reason"], "not-found", "120 characters is allowed");
});

test("reduced motion: no pulse", () => {
  const p = page(el("body", [el("td", [t("8.4.8")])]), { reduced: true });
  p.post(hl("8.4.8"));
  assert.equal(p.created[0]!.animations.length, 0);
});

test("a mark out of view scrolls the frame's own window to centre it, never an element's scrollIntoView", () => {
  const cell = el("td", [t("8.4.8")]);
  const p = page(el("body", [cell]), { markBox: { x: 10, y: 900, width: 40, height: 20 }, innerHeight: 600 });
  p.post(hl("8.4.8"));
  assert.deepEqual(p.scrolls, [{ top: 610, behavior: "instant" }]);
  assert.equal(p.created[0]!.scrolledIntoView, 0);
  assert.equal(cell.scrolledIntoView, 0);
});
