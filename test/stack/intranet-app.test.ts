import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, compose, getPage, intranetExec, readTrace } from "./helpers.ts";

// The intranet's plumbing: one front controller, routes per variant and mode, the staff layout,
// frame.js and the trace helper. Each lesson adds its own stack test.

test("the directory renders in the layout with the presenter origin and frame.js", async () => {
  const r = await getPage(`${ORIGINS.intranet}/`);
  assert.equal(r.status, 200);
  assert.match(r.text, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:8080">/);
  assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/);
  assert.match(r.text, /Ingrid Sandberg/);
  assert.match(r.text, /Nordvik intranet/);
  assert.match(r.text, /henrik\.dahl/);
  assert.match(r.text, /<nav class="sidebar"/);
});

test("frame.js is served as JavaScript", async () => {
  const res = await fetch(`${ORIGINS.intranet}/static/frame.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /javascript/);
  assert.match(await res.text(), /nordvik:location/);
});

test("an unknown variant is a 404 page in the layout", async () => {
  const r = await getPage(`${ORIGINS.intranet}/v/nope/vulnerable/`);
  assert.equal(r.status, 404);
  assert.match(r.text, /This page doesn(&#039;|&#39;|')t exist on the intranet\./);
  assert.match(r.text, /data-presenter-origin=/);
  assert.match(r.text, /<nav class="sidebar"/);
});

test("a bad mode is a 404", async () => {
  const r = await getPage(`${ORIGINS.intranet}/v/x/admin/`);
  assert.equal(r.status, 404);
  assert.match(r.text, /This page doesn(&#039;|&#39;|')t exist on the intranet\./);
});

test("an unknown path outside /v/ is a 404 page in the layout", async () => {
  const r = await getPage(`${ORIGINS.intranet}/nothing-here`);
  assert.equal(r.status, 404);
  assert.match(r.text, /This page doesn(&#039;|&#39;|')t exist on the intranet\./);
});

test("src and data are never served", async () => {
  for (const path of ["/src/app.php", "/data/employees.php", "/../src/app.php", "/data/staff-session.php", "/src/variants.php"]) {
    const r = await getPage(`${ORIGINS.intranet}${path}`);
    assert.ok(r.status === 403 || r.status === 404, `${path}: ${r.status}`);
    assert.doesNotMatch(r.text, /<\?php|declare\(strict_types|return \[/, `${path} leaks PHP source`);
  }
});

test("the trace helper reaches the presenter's trace stream", async () => {
  const marker = `probe-${Date.now()}`;
  const code = `require "/var/www/src/trace.php"; nordvik_trace("cmdi-append","vulnerable","note","${marker}"); echo "STATUS " . var_export(nordvik_trace_last_status(), true);`;
  const r = await compose("exec", "-T", "intranet", "php", "-r", code);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout.trim(), /^STATUS 20\d$/, "the intake accepted the event");
  const event = await readTrace("cmdi-append", (e) => e["kind"] === "note" && e["detail"] === marker);
  assert.equal(event["service"], "intranet");
  assert.equal(event["mode"], "vulnerable");
});

test("the trace helper swallows errors when the presenter can't be reached", async () => {
  const code = `require "/var/www/src/trace.php"; nordvik_trace("cmdi-append","vulnerable","note","probe"); echo "DONE " . var_export(nordvik_trace_last_status(), true);`;
  const r = await compose("exec", "-T", "-e", "TRACE_ENDPOINT=http://10.68.0.10:1/api/trace", "intranet", "php", "-r", code);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "DONE NULL");
});

test("a mode file that does not return a Closure is a plain 500 page without a trace", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "file_put_contents('/tmp/not-a-closure.php', '<?php return 1;');",
    "$r = nordvik_handler('/tmp/not-a-closure.php');",
    "echo json_encode(['handler' => $r === null]);",
    "$e = nordvik_server_error('/');",
    'echo "\\n" . $e->status . "\\n" . $e->body;',
    "unlink('/tmp/not-a-closure.php');",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stderr);
  const [first, status, ...body] = r.stdout.split("\n");
  assert.equal(first, '{"handler":true}');
  assert.equal(status, "500");
  assert.match(body.join("\n"), /Something went wrong/);
  assert.doesNotMatch(body.join("\n"), /not-a-closure|Stack trace|#0/);
});

test("a registered mode whose file does not return a Closure gives the plain 500 page through nordvik_route", async () => {
  // A registry passed to nordvik_route, so the real one (read-only in the image) is never touched.
  const code = [
    "require '/var/www/src/app.php';",
    "file_put_contents('/tmp/not-a-closure.php', '<?php return 1;');",
    "$r = nordvik_route('/v/probe/naive/finance/archive', 'GET', ['probe' => ['naive' => '/tmp/not-a-closure.php']]);",
    "unlink('/tmp/not-a-closure.php');",
    'echo $r->status . "\\n" . $r->body;',
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stderr);
  const [status, ...body] = r.stdout.split("\n");
  assert.equal(status, "500");
  const page = body.join("\n");
  assert.match(page, /Something went wrong/);
  assert.match(page, /<a class="brand" href="\/v\/probe\/naive\/">/, "in the mode's layout");
  assert.doesNotMatch(page, /not-a-closure|Stack trace|#0/);
  const left = await compose("exec", "-T", "intranet", "test", "-e", "/tmp/not-a-closure.php");
  assert.notEqual(left.code, 0, "the probe file is removed");
});

test("a handler that throws gives the plain 500 page in the mode's layout, not a bare error", async () => {
  // A registry passed to nordvik_route, so the real one (read-only in the image) is never touched.
  const code = [
    "require '/var/www/src/app.php';",
    `file_put_contents('/tmp/throws.php', '<?php return static function (Request $req): Response { throw new RuntimeException("probe-boom"); };');`,
    "try { $r = nordvik_route('/v/probe/fixed/it/network', 'GET', ['probe' => ['fixed' => '/tmp/throws.php']]); } finally { unlink('/tmp/throws.php'); }",
    'echo $r->status . "\\n" . $r->body;',
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const [status, ...body] = r.stdout.split("\n");
  assert.equal(status, "500");
  const page = body.join("\n");
  assert.match(page, /Something went wrong/);
  assert.match(page, /<a class="brand" href="\/v\/probe\/fixed\/">/, "in the mode's layout");
  assert.doesNotMatch(page, /probe-boom|RuntimeException|Stack trace|#0/);
});
