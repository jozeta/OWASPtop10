// frame.js's `nordvik:snapshot` (Back shows the step as it was): the page in the Victim pane answers the
// presenter, and only the presenter, with its DOM serialised in a narrow grammar and its computed styles
// inlined. Here frame.js runs in node:vm on a fake DOM: a page an XSS has been through still serialises
// to markup with no script, no handler, no URL and no form value, and the presenter accepts that markup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { MAX_SNAPSHOT_BYTES, snapshotDocument } from "../../presenter/src/snapshot.ts";

const SOURCE = readFileSync(new URL("../../targets/shop/src/public/frame.js", import.meta.url), "utf8");
const PRESENTER = "http://127.0.0.1:8080";

interface FakeNode {
  nodeType: number;
  localName?: string;
  data?: string;
  childNodes: FakeNode[];
  attrs?: Record<string, string>;
  value?: string;
  classList?: { contains: (c: string) => boolean };
  style?: Record<string, string>;
  getAttributeNames?: () => string[];
  getAttribute?: (n: string) => string | null;
}

const text = (data: string): FakeNode => ({ nodeType: 3, data, childNodes: [] });
const comment = (data: string): FakeNode => ({ nodeType: 8, data, childNodes: [] });
function el(localName: string, attrs: Record<string, string> = {}, children: FakeNode[] = [], style: Record<string, string> = {}): FakeNode {
  // `value` is the live value a field has (what was typed), as the DOM property is.
  return { nodeType: 1, localName, attrs, style, childNodes: children, value: attrs["value"] ?? (localName === "textarea" ? children.map((c) => c.data ?? "").join("") : ""), getAttributeNames: () => Object.keys(attrs), getAttribute: (n) => attrs[n] ?? null, classList: { contains: (c: string) => (attrs["class"] ?? "").split(/\s+/).includes(c) } };
}

function page(body: FakeNode, o: { presenterOrigin?: string } = {}) {
  const sent: { msg: Record<string, unknown>; origin: string }[] = [];
  const parent = { postMessage: (msg: Record<string, unknown>, origin: string) => sent.push({ msg: JSON.parse(JSON.stringify(msg)) as Record<string, unknown>, origin }) };
  const sibling = { postMessage: () => undefined };
  let handler: ((e: unknown) => void) | null = null;
  const window = { parent, addEventListener: (_t: string, h: (e: unknown) => void) => (handler = h) };
  const root = el("html", { lang: "en" }, [el("head", {}, [el("script", {}, [text("x")])]), body], { display: "block", color: "rgb(0, 0, 0)", "font-family": '"Inter", sans-serif' });
  const document = { documentElement: Object.assign(root, { dataset: { presenterOrigin: o.presenterOrigin ?? PRESENTER } }), body, getElementsByName: () => [] };
  const getComputedStyle = (n: FakeNode) => ({ getPropertyValue: (p: string) => n.style?.[p] ?? "" });
  const context = vm.createContext({ window, document, location: { href: "http://127.0.0.1:8082/v/x/vulnerable/" }, getComputedStyle, TextEncoder, Event: class {}, setTimeout, clearTimeout });
  vm.runInContext(SOURCE, context);
  const post = (data: unknown, from: { origin?: string; source?: unknown } = {}) => handler!({ data, origin: from.origin ?? PRESENTER, source: from.source ?? parent });
  const answers = () => sent.slice(1).map((s) => s.msg);
  return { sent, post, sibling, answers };
}

const XSSED = el("body", { onload: "steal()" }, [
  el("div", { class: "card", id: "main", style: "color:red", onclick: "x()", "data-secret": "1" }, [text("Hello & <welcome>")], { display: "flex", color: "rgb(20, 20, 20)", "background-image": "url(https://evil.example/pixel)", "margin-top": "8px" }),
  el("script", {}, [text("parent.postMessage('ran', '*')")]),
  el("img", { src: "x", onerror: "alert(1)", alt: "logo" }, [], { display: "inline", width: "40px", height: "20px" }),
  el("a", { href: "javascript:alert(1)", onmouseover: "x()" }, [text("a link")], { display: "inline", "text-decoration-line": "underline" }),
  el("iframe", { src: "https://evil.example/", srcdoc: "<script>x</script>" }, [], { display: "block", width: "300px", height: "150px" }),
  el("object", { data: "x.swf" }, [], { display: "inline" }),
  el("form", { action: "https://evil.example/" }, [
    el("input", { type: "text", name: "customer", value: "admin' -- -", placeholder: "Customer", onfocus: "x()" }, [], { display: "inline-block" }),
    el("input", { type: "text", class: "field masked", name: "secret", value: "hunter2" }, [], { display: "inline-block" }),
    el("input", { type: "search", name: "q", value: "a\u0001b\u007fc" }, [], { display: "inline-block" }),
    el("input", { type: "hidden", name: "csrf", value: "csrf-token-value" }, [], { display: "none" }),
    el("input", { type: "password", value: "s3cret" }, [], { display: "inline-block" }),
    el("textarea", {}, [text("private note")], { display: "inline-block" }),
    el("select", {}, [el("option", { value: "a", selected: "" }, [text("Option A")])], { display: "inline-block" }),
    el("button", { formaction: "javascript:x", type: "submit" }, [text("Sign in")], { display: "inline-block" }),
    el("input", { type: "submit", value: "Go" }, [], { display: "inline-block" }),
  ]),
  el("svg", { viewBox: "0 0 24 24", width: "24", height: "24", onload: "x()" }, [el("path", { d: "M1 1", "xlink:href": "javascript:x", fill: "url(https://evil.example/#g)", stroke: "currentColor" }), el("script", {}, [text("x")]), el("foreignObject", {}, [el("div", {}, [text("inside")])])]),
  el("custom-thing", {}, [text("custom")], { display: "block" }),
  el("noscript", {}, [text("no")]),
  el("style", {}, [text("body{background:url(https://evil.example/)}")]),
  el("div", {}, [text("font")], { display: "block", "font-family": 'a\\72l', "background-image": "linear-gradient(rgb(1, 2, 3), rgb(4, 5, 6))" }),
  comment("<script>x</script>"),
]);

test("a snapshot request from the presenter answers the page in the presenter's grammar, with none of the XSS", () => {
  const p = page(XSSED);
  p.post({ type: "nordvik:snapshot", id: "s-1" });
  const [reply] = p.answers();
  assert.equal(reply?.["type"], "nordvik:snapshot");
  assert.equal(reply?.["id"], "s-1");
  assert.equal(p.sent[1]!.origin, PRESENTER, "to the presenter's exact origin");
  const html = String(reply?.["html"]);
  const doc = snapshotDocument(html);
  assert.ok(doc !== null, `the presenter accepts it: ${html.slice(0, 400)}`);
  for (const gone of [/<script/i, /\son[a-z]+=/i, /javascript:/i, /evil\.example/, /<iframe/i, /<object/i, /<img/i, /hunter2|s3cret|csrf-token-value/, /href=|src=|srcdoc|action=/i, /class=|id=|data-secret/, /url\(/i, /<a[\s>]/, /<form/i, /foreignObject|inside/, /\\/, /<!--/]) {
    assert.ok(!gone.test(html), `${gone}: ${html}`);
  }
  assert.match(html, /Hello &amp; &lt;welcome&gt;/, "text stays, escaped");
  assert.match(html, /placeholder="Customer" value="admin' -- -">/, "a text field as it was: what was typed");
  assert.match(html, /<input style="[^"]*" type="text" value="•••••••">/, "a masked field: one bullet per character, never the value");
  assert.match(html, /<input style="[^"]*" type="search" value="a\uFFFDb\uFFFDc">/, "a control character in a value is shown as U+FFFD, and the still is kept");
  assert.match(html, /<input style="[^"]*" type="password" value="••••••">/, "a password field: bullets");
  assert.match(html, /<textarea style="[^"]*">private note<\/textarea>/, "a textarea as it was");
  assert.match(html, /<path d="M1 1" stroke="currentColor">/, "an SVG paint with a URL is left out, the others stay");
  assert.match(html, /<input style="[^"]*" type="submit" value="Go">/, "a button's label stays");
  assert.match(html, /Option A/);
  assert.match(html, /linear-gradient/, "a gradient is no URL");
  assert.match(html, /<span style="[^"]*width:40px;height:20px;/, "an image is an empty box of its size");
  assert.match(html, /<span style="display:block;">custom<\/span>/, "an unknown element is a span");
  assert.ok(html.startsWith('<html style="'), "the root's styles are inlined");
  assert.ok(html.includes("<head></head>"), "the head is empty");
});

test("only the parent at the presenter's exact origin may ask, with a well-formed id", () => {
  const p = page(el("body"));
  p.post({ type: "nordvik:snapshot", id: "s-1" }, { origin: "http://127.0.0.1:8091" });
  p.post({ type: "nordvik:snapshot", id: "s-1" }, { source: p.sibling });
  p.post({ type: "nordvik:snapshot", id: "<bad id>" });
  p.post({ type: "nordvik:snapshot" });
  assert.deepEqual(p.answers(), []);
});

test("a page over the size cap is refused, not cut", () => {
  const p = page(el("body", {}, [text("x".repeat(MAX_SNAPSHOT_BYTES + 1))]));
  p.post({ type: "nordvik:snapshot", id: "s-2" });
  assert.deepEqual(p.answers(), [{ type: "nordvik:snapshot-refused", id: "s-2", reason: "too-large" }]);
});
