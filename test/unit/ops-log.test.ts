// Nordvik Ops · Logs, the TypeScript side (A09 Task 2, R2 and R3): the store's line format, its escaping of control
// characters, its bounds per scope, and the viewer page, which renders every logged value as escaped text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LINE_MAX, MAX_ALERTS, MAX_LINES, OpsLog, VIEW_LINES } from "../../packages/ops-log/src/store.ts";
import { opsLogPage } from "../../packages/ops-log/src/page.ts";

const SCOPES = ["a/vulnerable", "a/naive", "a/fixed"];
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ /;

test("the bounds are R3's", () => {
  assert.deepEqual({ LINE_MAX, MAX_LINES, MAX_ALERTS, VIEW_LINES }, { LINE_MAX: 2048, MAX_LINES: 500, MAX_ALERTS: 50, VIEW_LINES: 30 });
});

test("a line is <time> <LEVEL> <source>: <component>: <message>", () => {
  const ops = new OpsLog(SCOPES);
  const log = ops.logger("a/vulnerable", "shop");
  log.info("search", 'q="wool" rows=1 from 10.68.0.20');
  log.warn("search", "database error");
  const [info, warn] = ops.view("a/vulnerable").lines;
  assert.match(info!, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ (INFO|WARN) shop: search: /);
  assert.match(info!, /^\S+ INFO shop: search: q="wool" rows=1 from 10\.68\.0\.20$/);
  assert.match(warn!, /^\S+ WARN shop: search: database error$/);
});

test("the time is the clock's, in UTC to the second", () => {
  const ops = new OpsLog(SCOPES, { now: () => new Date("2026-12-08T09:15:42.789Z") });
  ops.logger("a/fixed", "portal").info("http", "GET /login 200");
  ops.logger("a/fixed", "portal").alert("Title", "detail");
  const view = ops.view("a/fixed");
  assert.equal(view.lines[0], "2026-12-08T09:15:42Z INFO portal: http: GET /login 200");
  assert.deepEqual(view.alerts, [{ time: "09:15:42", title: "Title", detail: "detail" }]);
});

test("control characters, NUL and U+2028/U+2029 are escaped, so no value starts a line of its own", () => {
  const ops = new OpsLog(SCOPES);
  ops.logger("a/naive", "shop").info("sso", "a\nb\rc\0d\te\u0085f\u2028g\u2029h\u007fi");
  const { lines } = ops.view("a/naive");
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, STAMP);
  assert.ok(lines[0]!.endsWith(String.raw`INFO shop: sso: a\nb\rc\u0000d\u0009e\u0085f\u2028g\u2029h\u007fi`), lines[0]);
  // eslint-disable-next-line no-control-regex -- no control character may be left
  assert.doesNotMatch(lines[0]!, /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
});

test("the component and an alert's title and detail are escaped too", () => {
  const ops = new OpsLog(SCOPES);
  const log = ops.logger("a/naive", "shop");
  log.warn("se\narch", "x");
  log.alert("Tit\nle", "de\rtail");
  const view = ops.view("a/naive");
  assert.ok(view.lines[0]!.endsWith(String.raw`WARN shop: se\narch: x`));
  assert.deepEqual(view.alerts.map((a) => [a.title, a.detail]), [[String.raw`Tit\nle`, String.raw`de\rtail`]]);
});

test("a 3 000-byte message is cut to 2048 bytes on a UTF-8 boundary, ending in …", () => {
  const ops = new OpsLog(SCOPES);
  // "å" is two bytes: an odd cut point would split one.
  ops.logger("a/vulnerable", "shop").info("search", "å".repeat(1500));
  const line = ops.view("a/vulnerable").lines[0]!;
  const bytes = Buffer.byteLength(line);
  assert.ok(bytes <= LINE_MAX && bytes >= LINE_MAX - 4, `${bytes} bytes`);
  assert.ok(line.endsWith("å…"), line.slice(-5));
  assert.ok(!line.includes("\ufffd"), "no broken character");
  ops.logger("a/vulnerable", "shop").alert("t", "x".repeat(3000));
  const detail = ops.view("a/vulnerable").alerts[0]!.detail;
  assert.ok(Buffer.byteLength(detail) <= LINE_MAX && detail.endsWith("x…"));
});

test("a short line is kept whole", () => {
  const ops = new OpsLog(SCOPES);
  ops.logger("a/vulnerable", "shop").info("search", "x".repeat(1900));
  assert.ok(ops.view("a/vulnerable").lines[0]!.endsWith("x".repeat(1900)));
});

test("501 lines keep the last 500; the view shows the last VIEW_LINES, oldest first", () => {
  const ops = new OpsLog(SCOPES);
  const log = ops.logger("a/fixed", "shop");
  for (let i = 1; i <= 501; i++) log.info("n", String(i));
  const all = ops.all("a/fixed").lines;
  assert.equal(all.length, 500);
  assert.ok(all[0]!.endsWith(": n: 2"));
  assert.ok(all[499]!.endsWith(": n: 501"));
  const view = ops.view("a/fixed").lines;
  assert.equal(view.length, VIEW_LINES);
  assert.ok(view[0]!.endsWith(": n: 472"));
  assert.ok(view[29]!.endsWith(": n: 501"));
});

test("51 alerts keep the last 50", () => {
  const ops = new OpsLog(SCOPES);
  const log = ops.logger("a/fixed", "shop");
  for (let i = 1; i <= 51; i++) log.alert(`t${i}`, "d");
  const { alerts } = ops.view("a/fixed");
  assert.equal(alerts.length, 50);
  assert.equal(alerts[0]!.title, "t2");
  assert.equal(alerts[49]!.title, "t51");
});

test("an unknown scope throws, for a logger and for a view", () => {
  const ops = new OpsLog(SCOPES);
  assert.throws(() => ops.logger("b/vulnerable", "shop"), /scope/);
  assert.throws(() => ops.view("a/other"), /scope/);
  assert.throws(() => new OpsLog(SCOPES).logger("a/vulnerable", "Shop Two"), /source/);
});

test("a line in a/vulnerable is absent from a/naive and a/fixed; clear() empties every scope", () => {
  const ops = new OpsLog(SCOPES);
  const log = ops.logger("a/vulnerable", "shop");
  log.info("search", "only here");
  log.alert("Only here", "d");
  assert.equal(ops.view("a/vulnerable").lines.length, 1);
  for (const s of ["a/naive", "a/fixed"]) assert.deepEqual(ops.view(s), { lines: [], alerts: [] });
  ops.clear();
  assert.deepEqual(ops.view("a/vulnerable"), { lines: [], alerts: [] });
  // A logger made before the clear still writes to its scope.
  log.info("search", "after");
  assert.equal(ops.view("a/vulnerable").lines.length, 1);
});

const PAYLOAD = "<img src=x onerror=alert(1)>";
const ORIGIN = "http://127.0.0.1:8080";

test("the page escapes a logged <img> in a line and in an alert", () => {
  const ops = new OpsLog(SCOPES);
  const log = ops.logger("a/vulnerable", "shop");
  log.info("search", `q="${PAYLOAD}" & 'x'`);
  log.alert(PAYLOAD, PAYLOAD);
  const html = opsLogPage({ source: "shop", presenterOrigin: ORIGIN, view: ops.view("a/vulnerable") });
  assert.ok(!html.includes("<img"), "no img element");
  assert.match(html, /q=&quot;&lt;img src=x onerror=alert\(1\)&gt;&quot; &amp; &#39;x&#39;/);
  assert.match(html, /<li class="ops-alert"><time>\d\d:\d\d:\d\d<\/time> <strong>&lt;img src=x onerror=alert\(1\)&gt;<\/strong> <span>&lt;img src=x onerror=alert\(1\)&gt;<\/span><\/li>/);
});

test("the page shows the lines oldest first in one pre.ops-lines, and the alerts as a list", () => {
  const ops = new OpsLog(SCOPES);
  const log = ops.logger("a/naive", "portal");
  log.info("http", "first");
  log.info("http", "second");
  const html = opsLogPage({ source: "portal", presenterOrigin: ORIGIN, view: ops.view("a/naive") });
  assert.equal(html.match(/<pre class="ops-lines">/g)?.length, 1);
  assert.match(html, /<div class="ops-scroll"><pre class="ops-lines">[^<]*<\/pre><\/div>/, "the pre sits alone in its scroller");
  const pre = /<pre class="ops-lines">([^<]*)<\/pre>/.exec(html)?.[1];
  assert.ok(pre, "the pre holds text only");
  assert.match(pre!, /^\S+ INFO portal: http: first\n\S+ INFO portal: http: second$/);
  assert.match(html, /No alerts\./);
  assert.doesNotMatch(html, /No log entries\./);
});

test("an empty scope's page: No log entries. and No alerts., the page's furniture, nothing else", () => {
  const html = opsLogPage({ source: "shop", presenterOrigin: ORIGIN, view: { lines: [], alerts: [] } });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:8080">/);
  assert.match(html, /<script src="\/static\/frame\.js" defer><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/static\/ops\/ops\.css">/);
  assert.match(html, /Nordvik Ops · Logs/);
  assert.match(html, /<span class="ops-source">shop<\/span>/);
  assert.match(html, /<a class="ops-refresh" href="logs">Refresh<\/a>/);
  assert.match(html, /<pre class="ops-lines ops-empty">No log entries\.<\/pre>/);
  assert.match(html, /<p class="ops-empty">No alerts\.<\/p>/);
  assert.equal(html.match(/<script/g)?.length, 1, "no script but frame.js");
  assert.doesNotMatch(html, /<form|<input|style=/);
});

test("the page shows a notice when the view carries one, escaped", () => {
  const html = opsLogPage({ source: "intranet", presenterOrigin: ORIGIN, view: { lines: [], alerts: [], notice: "<b>The log file is missing.</b>" } });
  assert.match(html, /<p class="ops-notice" role="status">&lt;b&gt;The log file is missing\.&lt;\/b&gt;<\/p>/);
});

test("the page escapes the presenter origin and the source", () => {
  const html = opsLogPage({ source: "shop", presenterOrigin: 'http://x"><script>', view: { lines: [], alerts: [] } });
  assert.match(html, /data-presenter-origin="http:\/\/x&quot;&gt;&lt;script&gt;"/);
  assert.equal(html.match(/<script/g)?.length, 1);
});
