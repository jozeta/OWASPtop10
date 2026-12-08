// A09's plumbing on the running stack (Task 2): Nordvik Ops · Logs before any lesson exists, so the tests call the code
// directly. The intranet's PHP store (`ops-log.php`, through `intranetExec`): R3's format, its escaping and bounds, scopes
// kept apart, the page of an empty scope, and clearIntranetTmp emptying /tmp/ops. The shop's and the portal's images
// carry the package (the same store and page, run inside each container), all three serve the one ops.css, and the
// shop's and the portal's reset hooks answer loopback only. The last test (Task 5) compares the PHP page and the TS page:
// the same element structure and class names.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ORIGINS, a09Base, clearIntranetTmp, compose, getPage, intranetExec, parseOpsPage, resetA09Intranet, resetA09Portal, resetA09Shop } from "./helpers.ts";

const APP = "require '/var/www/src/app.php';";
const SCOPE = "log-injection/vulnerable";

beforeEach(resetA09Intranet);

/** Runs PHP in the intranet with app.php loaded and returns its stdout; fails on a non-zero exit. */
async function php(code: string): Promise<string> {
  const r = await intranetExec(`${APP} ${code}`);
  assert.equal(r.code, 0, `php failed: ${r.stdout}${r.stderr}`);
  return r.stdout;
}

/** The scope's local log file, as the PHP store wrote it. */
const logFile = (scope: string) => `/tmp/ops/log/${scope.replace("/", "-")}.log`;

test("PHP: nordvik_ops_line is <time> <LEVEL> intranet: <component>: <message>, control characters escaped", async () => {
  const out = await php(`echo nordvik_ops_line('WARN', 'sso', "a\\nb\\rc\\0d" . "\\u{2028}e"), "|", nordvik_ops_line('INFO', 'network', '<img src=x onerror=alert(1)>');`);
  const [first, second] = out.split("|");
  assert.match(first!, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ WARN intranet: sso: a\\nb\\rc\\u0000d\\u2028e$/);
  assert.match(second!, /^\S+ INFO intranet: network: <img src=x onerror=alert\(1\)>$/);
});

test("PHP: a 3 000-byte message is cut to 2048 bytes on a UTF-8 boundary with …; an unknown level is refused", async () => {
  const out = await php(`$l = nordvik_ops_line('INFO', 'sso', str_repeat("\\u{e5}", 1500)); echo strlen($l), "|", mb_check_encoding($l, 'UTF-8') ? 'utf8' : 'broken', "|", substr($l, -5);`);
  const [bytes, enc, tail] = out.split("|");
  assert.ok(Number(bytes) <= 2048 && Number(bytes) >= 2044, `${bytes} bytes`);
  assert.equal(enc, "utf8");
  assert.equal(tail, "å…");
  const bad = await intranetExec(`${APP} try { nordvik_ops_line('DEBUG', 'x', 'y'); echo 'accepted'; } catch (InvalidArgumentException) { echo 'refused'; }`);
  assert.equal(bad.stdout, "refused");
});

test("PHP: appends count the local lines, 501 keep the last 500, and the view shows the last 30, oldest first", async () => {
  const out = await php(`$s = '${SCOPE}'; $n = 0; for ($i = 1; $i <= 501; $i++) { $n = nordvik_ops_append($s, nordvik_ops_line('INFO', 'n', (string) $i)); } $v = nordvik_ops_view($s); echo $n, "|", count($v['lines']), "|", $v['lines'][0], "|", $v['lines'][29], "|", count(file('${logFile(SCOPE)}'));`);
  const [count, viewLines, first, last, fileLines] = out.split("|");
  assert.equal(count, "500");
  assert.equal(viewLines, "30");
  assert.match(first!, /: n: 472$/);
  assert.match(last!, /: n: 501$/);
  assert.equal(fileLines, "500");
  const mode = (await compose("exec", "-T", "intranet", "stat", "-c", "%a %U", logFile(SCOPE))).stdout.trim();
  assert.equal(mode, "644 www-data");
});

test("PHP: append escapes a line's control characters, append_raw does not, and both keep LINE_MAX", async () => {
  const out = await php(`$s = '${SCOPE}'; nordvik_ops_append($s, "one\\ntwo"); nordvik_ops_append_raw($s, "three\\rfour\\nfive"); nordvik_ops_append_raw($s, str_repeat('x', 3000)); echo json_encode(file_get_contents('${logFile(SCOPE)}'));`);
  const text = JSON.parse(out) as string;
  const lines = text.split("\n");
  assert.equal(lines.pop(), "", "the file ends with a line break");
  assert.deepEqual(lines.slice(0, 3), ["one\\ntwo", "three\rfour", "five"]);
  assert.ok(Buffer.byteLength(lines[3]!) <= 2048 && lines[3]!.endsWith("x…"));
});

test("PHP: alerts are kept per scope, escaped, the last 50; scopes stay apart", async () => {
  const out = await php(`$s = '${SCOPE}'; for ($i = 1; $i <= 51; $i++) { nordvik_ops_alert($s, "t$i", "d\\n<b>"); } nordvik_ops_append($s, nordvik_ops_line('INFO', 'sso', 'only here')); echo json_encode([nordvik_ops_view($s), nordvik_ops_view('log-injection/naive'), nordvik_ops_view('log-injection/fixed')]);`);
  const [mine, naive, fixed] = JSON.parse(out) as { lines: string[]; alerts: { time: string; title: string; detail: string }[] }[];
  assert.equal(mine!.alerts.length, 50);
  assert.equal(mine!.alerts[0]!.title, "t2");
  assert.equal(mine!.alerts[49]!.title, "t51");
  assert.match(mine!.alerts[0]!.time, /^\d\d:\d\d:\d\d$/);
  assert.equal(mine!.alerts[0]!.detail, "d\\n<b>");
  assert.equal(mine!.lines.length, 1);
  for (const other of [naive!, fixed!]) assert.deepEqual(other, { lines: [], alerts: [] });
});

test("PHP: an unknown scope is refused; nordvik_ops_scope reads a Request's variant and mode", async () => {
  const out = await php(`echo nordvik_ops_scope(new Request('brute-force-no-alert', 'fixed', 'ops/logs', 'GET', [], [])), "|"; foreach (['cmdi-append/vulnerable', 'log-injection/other', '../x'] as $s) { try { nordvik_ops_append($s, 'x'); echo 'accepted '; } catch (InvalidArgumentException) { echo 'refused '; } }`);
  assert.equal(out, "brute-force-no-alert/fixed|refused refused refused ");
  assert.equal((await compose("exec", "-T", "intranet", "sh", "-c", "ls /tmp/ops/log 2>/dev/null | wc -l")).stdout.trim(), "0");
});

test("PHP: the page of an empty scope: No log entries., No alerts., one pre.ops-lines, no-store", async () => {
  const out = await php(`$r = nordvik_ops_page(new Request('log-injection', 'naive', 'ops/logs', 'GET', [], []), nordvik_ops_view('log-injection/naive'), 'intranet'); echo json_encode([$r->status, $r->headers, $r->body]);`);
  const [status, headers, body] = JSON.parse(out) as [number, Record<string, string>, string];
  assert.equal(status, 200);
  assert.equal(headers["Cache-Control"], "no-store");
  assert.match(headers["Content-Type"]!, /^text\/html; charset=utf-8$/);
  assert.equal(body.match(/<pre class="ops-lines[^"]*">/g)?.length, 1);
  assert.match(body, /No log entries\./);
  assert.match(body, /No alerts\./);
  assert.match(body, /data-presenter-origin="http:\/\/127\.0\.0\.1:8080"/);
  assert.match(body, /<script src="\/static\/frame\.js" defer><\/script>/);
  assert.match(body, /<link rel="stylesheet" href="\/static\/ops\/ops\.css">/);
  assert.deepEqual(parseOpsPage(body), { lines: [], alerts: [] });
});

test("PHP: the page escapes a logged <img> in a line and in an alert", async () => {
  const out = await php(`$s = 'log-injection/fixed'; nordvik_ops_append($s, nordvik_ops_line('WARN', 'sso', 'sign-in failed for <img src=x onerror=alert(1)>')); nordvik_ops_alert($s, '<img src=x onerror=alert(1)>', '<img src=x onerror=alert(1)>'); echo nordvik_ops_page(new Request('log-injection', 'fixed', 'ops/logs', 'GET', [], []), nordvik_ops_view($s), 'intranet')->body;`);
  assert.ok(!out.includes("<img"), "no img element");
  const view = parseOpsPage(out);
  assert.match(view.lines[0]!, /^\S+ WARN intranet: sso: sign-in failed for <img src=x onerror=alert\(1\)>$/);
  assert.deepEqual(view.alerts.map((a) => [a.title, a.detail]), [["<img src=x onerror=alert(1)>", "<img src=x onerror=alert(1)>"]]);
});

test("PHP: nordvik_ops_routes answers ops/logs with the view it is given, and anything else with the next handler", async () => {
  const out = await php(`$h = nordvik_ops_routes(static fn (Request $r): array => ['lines' => ['line of ' . $r->mode], 'alerts' => []], static fn (Request $r): Response => new Response(299, 'next ' . $r->path)); $a = $h(new Request('log-injection', 'naive', 'ops/logs', 'GET', [], [])); $b = $h(new Request('log-injection', 'naive', 'sso/login', 'GET', [], [])); echo json_encode([$a->status, $a->body, $b->status, $b->body]);`);
  const [aStatus, aBody, bStatus, bBody] = JSON.parse(out) as [number, string, number, string];
  assert.equal(aStatus, 200);
  assert.deepEqual(parseOpsPage(aBody).lines, ["line of naive"]);
  assert.deepEqual([bStatus, bBody], [299, "next sso/login"]);
});

test("clearIntranetTmp empties /tmp/ops", async () => {
  await php(`nordvik_ops_append('${SCOPE}', 'x'); nordvik_ops_alert('${SCOPE}', 't', 'd');`);
  assert.equal((await compose("exec", "-T", "intranet", "sh", "-c", "test -d /tmp/ops && echo there")).stdout.trim(), "there");
  await clearIntranetTmp();
  assert.equal((await compose("exec", "-T", "intranet", "sh", "-c", "test -e /tmp/ops && echo there || echo gone")).stdout.trim(), "gone");
});

const PKG = readFileSync(new URL("../../packages/ops-log/static/ops.css", import.meta.url));

test("the shop, the portal and the intranet serve the one ops.css at /static/ops/ops.css", async () => {
  for (const origin of [ORIGINS.shop, ORIGINS.portal, ORIGINS.intranet]) {
    const res = await fetch(`${origin}/static/ops/ops.css`, { signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 200, origin);
    assert.match(res.headers.get("content-type") ?? "", /^text\/css/);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(PKG), `${origin} serves the package's ops.css`);
  }
});

test("the shop's and the portal's images carry the package: the store escapes and the page escapes, in the container", async () => {
  const js = `const { OpsLog } = await import('/app/packages/ops-log/src/store.ts'); const { opsLogPage } = await import('/app/packages/ops-log/src/page.ts'); const ops = new OpsLog(['x/fixed']); ops.logger('x/fixed', 'shop').info('search', 'a\\nb <img src=x onerror=alert(1)>'); process.stdout.write(opsLogPage({ source: 'shop', presenterOrigin: 'http://127.0.0.1:8080', view: ops.view('x/fixed') }));`;
  for (const service of ["shop", "portal"]) {
    const r = await compose("exec", "-T", service, "node", "--input-type=module", "-e", js);
    assert.equal(r.code, 0, `${service}: ${r.stderr}`);
    assert.ok(!r.stdout.includes("<img"), service);
    assert.match(parseOpsPage(r.stdout).lines[0]!, /^\S+ INFO shop: search: a\\nb <img src=x onerror=alert\(1\)>$/);
  }
});

test("the shop's and the portal's A09 reset hooks answer loopback only; resetA09Shop and resetA09Portal call them", async () => {
  for (const origin of [ORIGINS.shop, ORIGINS.portal]) {
    const res = await fetch(`${origin}/__test/a09/ops-log/reset`, { method: "POST", signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 404, `${origin}: through the gateway the peer is not loopback`);
    assert.doesNotMatch(await res.text(), /^ok$/);
  }
  await resetA09Shop();
  await resetA09Portal();
});

/** A page's elements in order: each tag (a closing one with `/`) and its classes, nothing of the text. */
function structure(html: string): string[] {
  return [...html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi)].map(([, close, tag, attrs]) => {
    const classes = /\bclass="([^"]*)"/.exec(attrs!)?.[1];
    return `${close}${tag!.toLowerCase()}${classes ? `.${classes.trim().split(/\s+/).join(".")}` : ""}`;
  });
}

test("the intranet's and the shop's viewers of an empty scope have the same element structure and class names", async () => {
  await resetA09Shop();
  const intranet = await getPage(`${a09Base("log-injection", "naive")}ops/logs`);
  const shop = await getPage(`${a09Base("attack-leaves-no-trace", "naive")}ops/logs`);
  for (const page of [intranet, shop]) assert.equal(page.status, 200);
  const php = structure(intranet.text);
  for (const part of ["span.ops-source", "a.ops-refresh", "p.ops-empty", "div.ops-scroll", "pre.ops-lines.ops-empty"]) assert.ok(php.includes(part), `${part} in ${php.join(" ")}`);
  assert.deepEqual(php, structure(shop.text));
});
