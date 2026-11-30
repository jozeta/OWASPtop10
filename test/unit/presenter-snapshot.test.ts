// "Back shows the step as it was": the Victim pane's still. frame.js serialises the page; the presenter
// accepts only markup in frame.js's own narrow grammar (anything else, a script, an event handler, a URL,
// an entity it never writes, is refused whole), keeps it in memory under a random id, and serves it as a
// sandboxed, script-less document from its own origin to a same-origin frame only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import { MAX_SNAPSHOT_BYTES, MAX_SNAPSHOTS, SNAPSHOT_ATTRS, SNAPSHOT_CSP, SNAPSHOT_PROPS, SNAPSHOT_SVG, SNAPSHOT_TAGS, SnapshotStore, snapshotDocument } from "../../presenter/src/snapshot.ts";
import { listen, makeDeps, noKeys } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

const BODY = '<body style="display:block;margin-top:8px;"><div style="display:flex;color:rgb(20, 20, 20);font-family:&quot;Inter&quot;, sans-serif;">Hello &amp; welcome &lt;admin&gt;</div><input style="display:inline-block;" type="text" placeholder="Customer number"><svg viewBox="0 0 24 24" width="24" height="24"><path d="M9.5 6l6 6-6 6" fill="none" stroke="currentColor"></path></svg><input type="submit" value="Sign in"></body>';
const valid = (body = BODY) => `<html style="display:block;color:rgb(0, 0, 0);"><head></head>${body}</html>`;

test("a page in frame.js's grammar becomes a whole document with the presenter's own head", () => {
  const doc = snapshotDocument(valid());
  assert.ok(doc !== null);
  assert.match(doc, /^<!doctype html><html style="display:block;color:rgb\(0, 0, 0\);"><head><meta charset="utf-8"><title>As it was<\/title><style>/);
  assert.ok(doc.endsWith(`${BODY}</html>`));
});

test("hostile markup is refused whole: scripts, handlers, URLs, frames, objects, entities, comments, raw text", () => {
  const hostile = [
    "<script>parent.postMessage(1,'*')</script>",
    "<SCRIPT>x</SCRIPT>",
    '<img src="x" onerror="alert(1)">',
    '<div onclick="x()">a</div>',
    '<div onmouseover="x()">a</div>',
    '<a href="javascript:alert(1)">a</a>',
    '<a href="https://example.com/">a</a>',
    '<a xlink:href="javascript:x">a</a>',
    '<iframe src="https://example.com/"></iframe>',
    '<iframe srcdoc="&lt;script&gt;x&lt;/script&gt;"></iframe>',
    '<object data="x"></object>',
    '<embed src="x">',
    '<form action="https://example.com/"><button formaction="javascript:x">a</button></form>',
    '<button formaction="javascript:x">a</button>',
    '<meta http-equiv="refresh" content="0;url=https://example.com/">',
    '<link rel="stylesheet" href="https://example.com/x.css">',
    "<style>body{background:url(https://example.com/)}</style>",
    "<base href=\"https://example.com/\">",
    "<!-- a comment -->",
    "<!doctype html>",
    "<?xml version='1.0'?>",
    "<![CDATA[x]]>",
    "<template><script>x</script></template>",
    "<svg><script>x</script></svg>",
    "<svg><foreignObject><div>x</div></foreignObject></svg>",
    "<svg><use href=\"#x\"></use></svg>",
    "<svg><animate attributeName=\"href\" to=\"javascript:x\"></animate></svg>",
    "<math><mi>x</mi></math>",
    "<textarea>x</textarea><script>y</script>",
    "<noscript><p>x</p></noscript>",
    "<plaintext>",
    "<xmp>x</xmp>",
    '<div style="background-image:url(https://example.com/)">a</div>',
    '<div style="background-image:URL(data:image/png;base64,AAAA)">a</div>',
    '<div style="background-image:u&#114;l(x)">a</div>',
    '<div style="background:u\\72l(x)">a</div>',
    '<div style="width:expression(alert(1));">a</div>',
    '<div style="background-image:image-set(&quot;x.png&quot; 1x);">a</div>',
    '<div style="behavior:url(x.htc);">a</div>',
    '<div style="-moz-binding:url(x);">a</div>',
    '<div style="content:attr(x);">a</div>',
    '<div style="color:red">a</div>', // no closing ;, not frame.js's form
    '<div style="color:red;" style="color:blue;">a</div>',
    "<div class=\"x\">a</div>",
    "<div id=\"x\">a</div>",
    "<div title='x'>a</div>",
    "<div title=x>a</div>",
    "<div data-x=\"1\">a</div>",
    '<input type="hidden" value="csrf-token">',
    '<input type="checkbox" value="on">',
    '<svg><path d="M1 1" fill="url(https://example.com/#x)"></path></svg>',
    '<svg><path d="M1 1" stroke="url(#x)"></path></svg>',
    '<svg><path d="M1 1" fill="u&#114;l(x)"></path></svg>',
    "<textarea><div>x</div></textarea>",
    "&#60;script&#62;",
    "&#x3c;script&#x3e;",
    "&lt;ok&gt; &nbsp;",
    "a & b",
    "a < b",
    "a > b",
    "a\u0000b",
    "a\u001bb",
    "<div>a",
    "a</div>",
    "<div><span>a</div></span>",
    "<br></br>",
    "<html><head></head><body></body></html>",
    "<body>nested</body>",
    "<head></head>",
    "<div/>",
    "<div >a</div>",
    "<div\tstyle=\"color:red;\">a</div>",
    "<custom-element>a</custom-element>",
  ];
  for (const h of hostile) {
    assert.equal(snapshotDocument(valid(`<body>${h}</body>`)), null, h);
  }
  for (const doc of [
    "",
    "<body></body>",
    `${valid()} `,
    ` ${valid()}`,
    `${valid()}<script>x</script>`,
    `<html><head><script>x</script></head><body></body></html>`,
    `<html><head></head>text<body></body></html>`,
    `<html><head></head><body></body><body></body></html>`,
    `<html onload="x()"><head></head><body></body></html>`,
    `<html><head></head><body onload="x()"></body></html>`,
  ]) {
    assert.equal(snapshotDocument(doc), null, doc);
  }
  for (const notText of [undefined, null, 5, {}, ["<html>"]]) assert.equal(snapshotDocument(notText), null);
});

test("the size cap counts UTF-8 bytes, and too deep a page is refused", () => {
  const filler = (n: number) => valid(`<body>${"x".repeat(n)}</body>`);
  const overhead = Buffer.byteLength(filler(0));
  assert.ok(snapshotDocument(filler(MAX_SNAPSHOT_BYTES - overhead)) !== null, "exactly the cap");
  assert.equal(snapshotDocument(filler(MAX_SNAPSHOT_BYTES - overhead + 1)), null, "one byte over");
  const wide = valid(`<body>${"å".repeat(Math.ceil(MAX_SNAPSHOT_BYTES / 2))}</body>`);
  assert.ok(wide.length < MAX_SNAPSHOT_BYTES, "fewer characters than the cap");
  assert.equal(snapshotDocument(wide), null, "but more bytes");
  assert.equal(snapshotDocument(valid(`<body>${"<div>".repeat(600)}${"</div>".repeat(600)}</body>`)), null);
  assert.ok(snapshotDocument(valid(`<body>${"<div>".repeat(200)}${"</div>".repeat(200)}</body>`)) !== null);
});

test("as it was: a text field keeps what was typed (a masked one only bullets), a button its label, a textarea its text", () => {
  for (const type of ["submit", "button", "reset", "text", "search", "email", "url", "tel", "number", "password"]) {
    assert.ok(snapshotDocument(valid(`<body><input type="${type}" value="admin&#39;"></body>`)) === null, `${type}: only the four entities`);
    assert.ok(snapshotDocument(valid(`<body><input type="${type}" value="admin&quot; -- -"></body>`)) !== null, type);
  }
  assert.ok(snapshotDocument(valid('<body><input value="typed"></body>')) !== null, "an input with no type is a text field");
  assert.ok(snapshotDocument(valid("<body><textarea>a note &amp; more</textarea></body>")) !== null);
  for (const type of ["hidden", "checkbox", "radio", "file", "image", "color", "range", "date", ""]) assert.equal(snapshotDocument(valid(`<body><input type="${type}" value="x"></body>`)), null, type);
  assert.equal(snapshotDocument(valid('<body><input value="x" type="submit"></body>')), null, "value after type only, as frame.js writes it");
  assert.equal(snapshotDocument(valid('<body><div value="x"></div></body>')), null);
});

test("frame.js writes only what the presenter accepts: the same tags, attributes and style properties", () => {
  const frame = readFileSync(new URL("../../targets/shop/src/public/frame.js", import.meta.url), "utf8");
  const list = (name: string) => {
    const m = new RegExp(`const ${name} = \\[([^\\]]*)\\];`).exec(frame);
    assert.ok(m, name);
    return [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
  };
  assert.deepEqual(list("SNAP_TAGS"), [...SNAPSHOT_TAGS]);
  assert.deepEqual(list("SNAP_SVG"), [...SNAPSHOT_SVG]);
  assert.deepEqual(list("SNAP_ATTRS"), [...SNAPSHOT_ATTRS]);
  const props = [...list("SNAP_INHERITED"), ...[...frame.matchAll(/^ {4}"([a-z-]+)": "[^"]*",$/gm)].map((m) => m[1]!), ...list("SNAP_SIZED")];
  assert.deepEqual([...new Set(props)].sort(), [...SNAPSHOT_PROPS].sort());
  for (const bad of ["script", "iframe", "object", "embed", "style", "link", "meta", "base", "template", "foreignObject", "use", "a "]) assert.ok(!(SNAPSHOT_TAGS as readonly string[]).includes(bad) && !(SNAPSHOT_SVG as readonly string[]).includes(bad), bad);
  for (const bad of ["href", "src", "srcset", "srcdoc", "action", "formaction", "xlink:href", "class", "id", "value"]) assert.ok(!(SNAPSHOT_ATTRS as readonly string[]).includes(bad), bad);
  assert.ok(SNAPSHOT_ATTRS.every((a) => !/^on/i.test(a)));
});

test("the store: random 192-bit ids, the newest per step wins, a cap on the count, clear", () => {
  const store = new SnapshotStore();
  const ids = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const id = store.put(`k${i % 3}`, "doc");
    assert.match(id, /^[A-Za-z0-9_-]{32}$/);
    ids.add(id);
  }
  assert.equal(ids.size, 2000, "never the same id twice");
  assert.equal(store.size, 3, "one per key");
  const a = store.put("step-1", "first");
  const b = store.put("step-1", "second");
  assert.equal(store.get(a), undefined, "the older one for that step is gone");
  assert.equal(store.get(b), "second");
  const many = Array.from({ length: MAX_SNAPSHOTS + 5 }, (_, i) => store.put(`many-${i}`, `doc-${i}`));
  assert.equal(store.size, MAX_SNAPSHOTS);
  assert.equal(store.get(many[0]!), undefined, "the oldest went first");
  assert.equal(store.get(many.at(-1)!), `doc-${MAX_SNAPSHOTS + 4}`);
  store.clear();
  assert.equal(store.size, 0);
  assert.equal(store.get(many.at(-1)!), undefined);
});

// ---- the routes ------------------------------------------------------------------------------------

let deps: Deps;
let pub: Running;
const screen = "\u001b[32mkali\u001b[0m$ id\nuid=1000(kali)";
let screenFails = false;

before(async () => {
  deps = await makeDeps({
    reset: async () => ({ restarted: ["shop"] }),
    keys: noKeys({
      screen: async () => {
        if (screenFails) throw new Error("the keys service isn't reachable");
        return screen;
      },
    }),
  });
  pub = await listen(createPublicApp(deps));
});

after(async () => {
  await pub.close();
});

const PAGE = "page-0123456789abcdef";
const SAME = { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" };
const post = (path: string, body: unknown, headers: Record<string, string> = { origin: deps.config.presenterOrigin }) =>
  fetch(pub.base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const store = async (body: unknown = { page: PAGE, variant: "sqli-auth-bypass", step: 0, html: valid() }) => {
  const r = await post("/api/snapshot", body);
  assert.equal(r.status, 200);
  return ((await r.json()) as { id: string }).id;
};

test("POST /api/snapshot needs the presenter's exact Origin and JSON", async () => {
  const body = { page: PAGE, variant: "sqli-auth-bypass", step: 0, html: valid() };
  assert.equal((await post("/api/snapshot", body, {})).status, 403, "no Origin");
  assert.equal((await post("/api/snapshot", body, { origin: deps.config.origins.shop })).status, 403, "a target's origin");
  assert.equal((await post("/api/snapshot", body, { origin: "null" })).status, 403, "an opaque origin");
  const text = await fetch(`${pub.base}/api/snapshot`, { method: "POST", headers: { origin: deps.config.presenterOrigin, "content-type": "text/plain" }, body: JSON.stringify(body) });
  assert.equal(text.status, 415);
});

test("POST /api/snapshot refuses a hostile page, an unknown lesson and a step it doesn't have", async () => {
  for (const body of [
    { page: PAGE, variant: "sqli-auth-bypass", step: 0, html: valid("<body><script>x</script></body>") },
    { page: PAGE, variant: "sqli-auth-bypass", step: 0, html: 5 },
    { variant: "made-up", step: 0, html: valid() },
    { page: PAGE, variant: "sqli-auth-bypass", step: 999, html: valid() },
    { page: PAGE, variant: "sqli-auth-bypass", step: -1, html: valid() },
    { page: PAGE, variant: "sqli-auth-bypass", step: 0.5, html: valid() },
    { page: PAGE, variant: "sqli-auth-bypass", step: "0", html: valid() },
    { page: PAGE, variant: "sqli-auth-bypass", step: 0, html: valid(), extra: 1 },
    { variant: "sqli-auth-bypass", step: 0, html: valid() },
    { page: "short", variant: "sqli-auth-bypass", step: 0, html: valid() },
    { page: "bad page id!", variant: "sqli-auth-bypass", step: 0, html: valid() },
    [valid()],
  ]) {
    assert.equal((await post("/api/snapshot", body)).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await post("/api/snapshot", { page: PAGE, variant: "sqli-auth-bypass", step: 0, html: "x".repeat(2 * 1024 * 1024) })).status, 413);
});

test("GET /api/snapshot/<id> serves the still as a sandboxed, script-less document to a same-origin frame only", async () => {
  const id = await store();
  const r = await fetch(`${pub.base}/api/snapshot/${id}`, { headers: SAME });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-security-policy"), SNAPSHOT_CSP);
  assert.equal(SNAPSHOT_CSP, "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.match(r.headers.get("content-type") ?? "", /^text\/html; charset=utf-8$/);
  assert.equal(r.headers.get("cross-origin-resource-policy"), "same-origin");
  const text = await r.text();
  assert.ok(text.startsWith("<!doctype html>"));
  assert.ok(!/<script/i.test(text) && !/ on[a-z]+=/i.test(text));
});

test("GET /api/snapshot/<id> refuses anything but a same-origin frame", async () => {
  const id = await store();
  const url = `${pub.base}/api/snapshot/${id}`;
  for (const headers of [
    {},
    { "sec-fetch-site": "cross-site", "sec-fetch-dest": "iframe" },
    { "sec-fetch-site": "same-site", "sec-fetch-dest": "iframe" },
    { "sec-fetch-site": "none", "sec-fetch-dest": "document" },
    { "sec-fetch-site": "same-origin", "sec-fetch-dest": "document" },
    { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" },
    { "sec-fetch-site": "same-origin" },
  ] as Record<string, string>[]) {
    const r = await fetch(url, { headers });
    assert.equal(r.status, 403, JSON.stringify(headers));
    assert.ok(!(await r.text()).includes("Hello"), "no snapshot text in the refusal");
  }
});

test("GET /api/snapshot: unknown, malformed and guessed ids are a 404 page, sandboxed like a still", async () => {
  await store();
  for (const id of ["0", "a".repeat(32), "A".repeat(31), "a".repeat(33), "..%2f..%2fetc", "%00"]) {
    const r = await fetch(`${pub.base}/api/snapshot/${id}`, { headers: SAME });
    assert.equal(r.status, 404, id);
    assert.equal(r.headers.get("content-security-policy"), SNAPSHOT_CSP, id);
    assert.match(r.headers.get("content-type") ?? "", /^text\/html; charset=utf-8$/);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.match(await r.text(), /no longer available/);
  }
});

test("two pages (two presenter tabs) keep their own stills of the same step", async () => {
  const mine = await store({ page: PAGE, variant: "sqli-auth-bypass", step: 0, html: valid() });
  const theirs = await store({ page: "page-fedcba9876543210", variant: "sqli-auth-bypass", step: 0, html: valid() });
  assert.equal((await fetch(`${pub.base}/api/snapshot/${mine}`, { headers: SAME })).status, 200);
  assert.equal((await fetch(`${pub.base}/api/snapshot/${theirs}`, { headers: SAME })).status, 200);
});

test("a newer still for the same step replaces the older one", async () => {
  const a = await store();
  const b = await store();
  assert.notEqual(a, b);
  assert.equal((await fetch(`${pub.base}/api/snapshot/${a}`, { headers: SAME })).status, 404);
  assert.equal((await fetch(`${pub.base}/api/snapshot/${b}`, { headers: SAME })).status, 200);
});

test("a Reset clears the resetting page's stills only: another tab keeps its own", async () => {
  const OTHER = "page-fedcba9876543210";
  const mine = await store();
  const theirs = await store({ page: OTHER, variant: "sqli-auth-bypass", step: 0, html: valid() });
  const r = await post("/api/reset", { scope: { kind: "service", name: "shop" }, page: PAGE });
  assert.equal(r.status, 200);
  assert.equal((await fetch(`${pub.base}/api/snapshot/${mine}`, { headers: SAME })).status, 404, "the resetting page's still is gone");
  assert.equal((await fetch(`${pub.base}/api/snapshot/${theirs}`, { headers: SAME })).status, 200, "the other tab's still stays");
  // A Reset that names no page (a caller without stills) clears none.
  assert.equal((await post("/api/reset", { scope: { kind: "service", name: "shop" } })).status, 200);
  assert.equal((await fetch(`${pub.base}/api/snapshot/${theirs}`, { headers: SAME })).status, 200);
  // A malformed page id is refused like a bad scope.
  assert.equal((await post("/api/reset", { scope: { kind: "service", name: "shop" }, page: "../x" })).status, 400);
});

test("SnapshotStore.clearPage drops one page's stills and keeps the others", () => {
  const s = new SnapshotStore();
  const a = s.put("page-aaaaaaaaaaaaaaaa#v#0", "a");
  const a2 = s.put("page-aaaaaaaaaaaaaaaa#v#1", "a2");
  const b = s.put("page-bbbbbbbbbbbbbbbb#v#0", "b");
  s.clearPage("page-aaaaaaaaaaaaaaaa");
  assert.equal(s.get(a), undefined);
  assert.equal(s.get(a2), undefined);
  assert.equal(s.get(b), "b");
  assert.equal(s.size, 1);
  assert.equal(s.put("page-aaaaaaaaaaaaaaaa#v#0", "again").length, 32, "the page can store again");
});

test("the presenter's frame-src lists its own snapshot path and nothing else of its origin", async () => {
  const csp = (await fetch(`${pub.base}/`)).headers.get("content-security-policy") ?? "";
  const frame = /frame-src ([^;]+)/.exec(csp)![1]!.split(" ");
  const own = frame.filter((f) => f.startsWith(deps.config.presenterOrigin));
  assert.deepEqual(own, [`${deps.config.presenterOrigin}/api/snapshot/`]);
  assert.ok(!frame.includes("'self'"));
});

test("GET /api/terminal/screen: the pane's text, to a same-origin fetch only", async () => {
  const url = `${pub.base}/api/terminal/screen`;
  const same = { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" };
  const r = await fetch(url, { headers: same });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(await r.json(), { text: screen });
  for (const headers of [{}, { "sec-fetch-site": "cross-site", "sec-fetch-dest": "empty" }, { "sec-fetch-site": "same-site", "sec-fetch-dest": "empty" }, { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" }] as Record<string, string>[]) {
    assert.equal((await fetch(url, { headers })).status, 403, JSON.stringify(headers));
  }
  assert.equal((await fetch(url, { method: "POST", headers: { ...same, origin: deps.config.presenterOrigin, "content-type": "application/json" }, body: "{}" })).status, 404, "GET only");
  screenFails = true;
  try {
    assert.equal((await fetch(url, { headers: same })).status, 502);
  } finally {
    screenFails = false;
  }
});
