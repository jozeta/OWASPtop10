import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { A07_STAFF, ORIGINS, clearIntranetTmp, closeTraceCursors, getPage, intranetExec, median, traceCursor } from "./helpers.ts";

// The intranet's staff single sign-on (targets/intranet/src/sso.php): accounts, sessions, failure
// counters and the shared sign-in handler of the brute-force and spraying modes. No lesson uses it
// yet, so the handler runs through a fixture mode on a temporary registry passed to nordvik_route
// (the real registry is read-only in the image), one `php -r` per request.

const FIXTURE = "/tmp/sso-fixture.php";
const THROTTLED = "/tmp/sso-fixture-throttled.php";
const VARIANT = "brute-force-hydra";
const BASE = `/v/${VARIANT}/fixed/`;

interface Answer {
  status: number;
  location: string;
  body: string;
  /** The session id after the request ('' when there is none). */
  sid: string;
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");

/** One request to the fixture mode, as the intranet's index.php would make it, with an optional NORDVIK_SSO cookie. */
async function request(method: "GET" | "POST", path: string, opts: { form?: Record<string, unknown>; sid?: string; file?: string } = {}): Promise<Answer> {
  const code = [
    "require '/var/www/src/app.php';",
    `$_POST = json_decode(base64_decode('${b64(opts.form ?? {})}'), true);`,
    opts.sid ? `$_COOKIE['NORDVIK_SSO'] = base64_decode('${Buffer.from(opts.sid).toString("base64")}');` : "",
    "$_SERVER['REMOTE_ADDR'] = '10.68.0.20';",
    `$r = nordvik_route('${BASE}${path}', '${method}', ['${VARIANT}' => ['fixed' => '${opts.file ?? FIXTURE}']]);`,
    "$sid = session_id(); if (session_status() === PHP_SESSION_ACTIVE) { session_write_close(); }",
    "echo json_encode(['status' => $r->status, 'location' => $r->headers['Location'] ?? '', 'body' => $r->body, 'sid' => $sid]);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout) as Answer;
}

before(async () => {
  await clearIntranetTmp();
  const fixture = "<?php return nordvik_sso_handler(fn () => null, fn () => null);";
  // A throttle that refuses the staff ID "blocked" before any verify, and a failure hook that logs.
  const throttled = `<?php return nordvik_sso_handler(
    fn (Request $req, string $staff) => $staff === 'blocked' ? new Response(429, 'Too many attempts') : null,
    function (Request $req, string $staff): void { file_put_contents('/tmp/sso-fixture-failed.log', $staff . "\\n", FILE_APPEND); },
  );`;
  const r = await intranetExec(`file_put_contents('${FIXTURE}', base64_decode('${Buffer.from(fixture).toString("base64")}')); file_put_contents('${THROTTLED}', base64_decode('${Buffer.from(throttled).toString("base64")}'));`);
  assert.equal(r.code, 0, r.stderr);
});

after(async () => {
  await intranetExec(`@unlink('${FIXTURE}'); @unlink('${THROTTLED}'); @unlink('/tmp/sso-fixture-failed.log');`);
  await clearIntranetTmp();
});

afterEach(() => closeTraceCursors());

test("every staff hash verifies its demo secret, and nothing else", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    `$staff = json_decode(base64_decode('${b64(A07_STAFF)}'), true);`,
    "$accounts = require '/var/www/data/staff-accounts.php';",
    "$out = ['accounts' => [], 'checks' => []];",
    "foreach ($accounts as $u => $a) { $out['accounts'][] = [$u, $a['name'], $a['title'], password_get_info($a['hash'])['algoName'], password_get_info($a['hash'])['options']['cost'] ?? 0]; }",
    "foreach ($staff as $s) { foreach ($staff as $t) { $ok = nordvik_sso_verify($s['username'], $t['secret']); $out['checks'][] = [$s['username'], $t['username'], $ok === null ? null : $ok['username']]; } }",
    "foreach ($staff as $s) { $out['checks'][] = [$s['username'], '', nordvik_sso_verify($s['username'], '') === null ? null : 'x']; }",
    "echo json_encode($out);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout) as { accounts: [string, string, string, string, number][]; checks: [string, string, string | null][] };
  assert.deepEqual(out.accounts.map(([u, n]) => [u, n]), A07_STAFF.map((s) => [s.username, s.name]), "the same twelve accounts, in directory order");
  for (const [u, , title, algo, cost] of out.accounts) {
    assert.match(u, /^[a-z]+\.[a-z]+$/, "an ASCII username");
    assert.ok(title.length > 0, `${u} has a title`);
    assert.equal(algo, "bcrypt", u);
    assert.equal(cost, 10, u);
  }
  for (const [user, secretOf, result] of out.checks) {
    if (user === secretOf) assert.equal(result, user, `${user} signs in with the demo secret`);
    else assert.equal(result, null, `${user} refuses ${secretOf || "an empty"} secret`);
  }
});

test("an unknown staff ID takes about as long as a wrong password", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "$t = static function (string $u): float { $s = hrtime(true); nordvik_sso_verify($u, 'not-the-password'); return (hrtime(true) - $s) / 1e6; };",
    "$t('henrik.dahl'); $t('nobody.here');",
    "$known = []; $unknown = [];",
    "for ($i = 0; $i < 12; $i++) { $known[] = $t('henrik.dahl'); $unknown[] = $t('nobody.here'); }",
    "echo json_encode(['known' => $known, 'unknown' => $unknown]);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const { known, unknown } = JSON.parse(r.stdout) as { known: number[]; unknown: number[] };
  assert.equal(known.length, 12);
  const k = median(known);
  const u = median(unknown);
  assert.ok(Math.abs(k - u) < 40, `medians ${k.toFixed(1)} ms (known) and ${u.toFixed(1)} ms (unknown) within 40 ms`);
  assert.ok(u > k / 2, `the unknown name runs a real bcrypt verify (${u.toFixed(1)} ms vs ${k.toFixed(1)} ms)`);
});

test("a counter counts within its window and per scope", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "$a = nordvik_counter_add('sso-test-a', '203.0.113.7', 1);",
    "$a2 = nordvik_counter_add('sso-test-a', '203.0.113.7', 1);",
    "$b = nordvik_counter_add('sso-test-b', '203.0.113.7', 1);",
    "$counts = [$a, $a2, $b, nordvik_counter_count('sso-test-a', '203.0.113.7', 1), nordvik_counter_count('sso-test-b', '203.0.113.7', 1), nordvik_counter_count('sso-test-a', 'other', 1)];",
    "usleep(1100000);",
    "$counts[] = nordvik_counter_count('sso-test-a', '203.0.113.7', 1);",
    "$counts[] = nordvik_counter_add('sso-test-a', '203.0.113.7', 1);",
    "$bad = 'none'; try { nordvik_counter_add('../evil', 'k', 1); } catch (\\Throwable $e) { $bad = 'refused'; }",
    "$counts[] = $bad;",
    "for ($i = 0; $i < 600; $i++) { nordvik_counter_add('sso-test-c', 'key-' . $i, 60); }",
    "$counts[] = count(json_decode(file_get_contents('/tmp/nordvik-sso/sso-test-c.json'), true));",
    "$counts[] = nordvik_counter_count('sso-test-c', 'key-599', 60);",
    "$counts[] = file_exists('/tmp/nordvik-sso/sso-test-a.json');",
    "echo json_encode($counts);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const [a, a2, b, countA, countB, other, expired, again, bad, keys, newest, file] = JSON.parse(r.stdout) as unknown[];
  assert.deepEqual([a, a2, b, countA, countB, other], [1, 2, 1, 2, 1, 0], "two failures in scope a, one in scope b");
  assert.equal(expired, 0, "outside the window nothing counts");
  assert.equal(again, 1, "a new failure starts over");
  assert.equal(bad, "refused", "a scope is a plain name, never a path");
  assert.equal(keys, 500, "at most 500 keys per file");
  assert.equal(newest, 1, "the newest key is kept");
  assert.equal(file, true, "one file per scope under /tmp/nordvik-sso");
});

test("the signed-in home page shows the account and Sign out, and fits", async () => {
  const page = await request("GET", "sso/login");
  const signed = await request("POST", "sso/login", { form: { staff: "linnea.forsberg", secret: "Kanelbulle1" }, sid: page.sid });
  assert.equal(signed.status, 303, signed.body);
  const home = await request("GET", "", { sid: signed.sid });
  assert.equal(home.status, 200);
  assert.match(home.body, /<span class="who">Signed in as <strong>linnea\.forsberg<\/strong> · Web developer<\/span>/);
  assert.match(home.body, /<form class="signout" method="post" action="\/v\/brute-force-hydra\/fixed\/sso\/logout"[^>]*><button type="submit">Sign out<\/button><\/form>/);
  assert.doesNotMatch(home.body, /henrik\.dahl/, "not the plain intranet's implicit staff");
  assert.match(home.body, /<h1>Staff directory<\/h1>/);
  assert.match(home.body, /<header class="top">/, "the one top bar");
  assert.match(home.body, /<link rel="stylesheet" href="\/nordvik\.css">/);
  const css = await (await fetch(`${ORIGINS.intranet}/nordvik.css`)).text();
  assert.match(css, /\.signout button \{/, "the Sign out button is styled for the top bar");
  assert.match(css, /\.masked \{ -webkit-text-security: disc; \}/);
});

test("the plain intranet still shows henrik.dahl without a sign-in", async () => {
  const r = await getPage(`${ORIGINS.intranet}/`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Signed in as <strong>henrik\.dahl<\/strong> · Systems administrator/);
  assert.doesNotMatch(r.text, /Sign out/);
  assert.equal(r.setCookies.length, 0, "no session for the plain intranet");
});

test("nordvik_sso_handler with no throttle signs in, refuses a wrong secret and signs out", async () => {
  const start = await request("GET", "");
  assert.equal(start.status, 303);
  assert.equal(start.location, `${BASE}sso/login`, "the directory is behind the sign-in");

  const login = await request("GET", "sso/login");
  assert.equal(login.status, 200);
  assert.match(login.body, /<title>Nordvik sign-in · Nordvik intranet<\/title>/);
  assert.match(login.body, /<form [^>]*method="post" action="\/v\/brute-force-hydra\/fixed\/sso\/login" autocomplete="off">/);
  assert.match(login.body, /<input [^>]*name="staff"[^>]*autocomplete="off"[^>]*data-1p-ignore/);
  assert.match(login.body, /<input [^>]*name="secret" type="text" class="masked"[^>]*autocomplete="off"/);
  assert.doesNotMatch(login.body, /type="password"|Signed in as|henrik\.dahl/);
  assert.match(login.sid, /^[A-Za-z0-9,-]{22,128}$/, "a session in PHP's own id format");
  const perms = await intranetExec(`echo substr(sprintf('%o', fileperms('/tmp/nordvik-sso-sessions')), -3), ' ', substr(sprintf('%o', fileperms('/tmp/nordvik-sso-sessions/${VARIANT}-fixed')), -3);`);
  assert.equal(perms.stdout.trim(), "700 700", "the session store is private, one folder per variant and mode");

  const wrong = await request("POST", "sso/login", { form: { staff: "henrik.dahl", secret: "guess" }, sid: login.sid });
  assert.equal(wrong.status, 200);
  assert.match(wrong.body, /Wrong staff ID or password\./);
  assert.match(wrong.body, /name="staff"/, "the form again");
  const odd = await request("POST", "sso/login", { form: { staff: ["henrik.dahl"], secret: { x: 1 } }, sid: login.sid });
  assert.equal(odd.status, 200, "fields that are not text are a wrong sign-in, not an error");
  assert.match(odd.body, /Wrong staff ID or password\./);

  const ok = await request("POST", "sso/login", { form: { staff: "henrik.dahl", secret: "fjord-sysadmin-demo-only", extra: "ignored" }, sid: login.sid });
  assert.equal(ok.status, 303, ok.body);
  assert.equal(ok.location, BASE);
  assert.notEqual(ok.sid, login.sid, "a new session id at sign-in");
  assert.match(ok.sid, /^[A-Za-z0-9,-]{22,128}$/);

  const home = await request("GET", "", { sid: ok.sid });
  assert.equal(home.status, 200);
  assert.match(home.body, /Signed in as <strong>henrik\.dahl<\/strong>/);
  const old = await request("GET", "", { sid: login.sid });
  assert.equal(old.status, 303, "the id from before the sign-in signs nobody in");
  const again = await request("GET", "sso/login", { sid: ok.sid });
  assert.equal(again.status, 303, "signed in: the sign-in page goes to the directory");
  assert.equal(again.location, BASE);
  const unknown = await request("GET", "it/nothing", { sid: ok.sid });
  assert.equal(unknown.status, 404);

  const planted = await request("GET", "", { sid: "attacker-chosen-session-id-0001" });
  assert.equal(planted.status, 303);
  assert.notEqual(planted.sid, "attacker-chosen-session-id-0001", "strict mode: an unknown id is never adopted");

  const out = await request("POST", "sso/logout", { sid: ok.sid });
  assert.equal(out.status, 303);
  assert.equal(out.location, `${BASE}sso/login`);
  const after = await request("GET", "", { sid: ok.sid });
  assert.equal(after.status, 303, "signed out");
  assert.equal(after.location, `${BASE}sso/login`);
});

test("the throttle runs before the verify and the failure hook only after a wrong secret", async () => {
  const refused = await request("POST", "sso/login", { form: { staff: "blocked", secret: "x" }, file: THROTTLED });
  assert.equal(refused.status, 429);
  assert.equal(refused.body, "Too many attempts");
  const wrong = await request("POST", "sso/login", { form: { staff: "saga.nilsson", secret: "x" }, file: THROTTLED });
  assert.equal(wrong.status, 200);
  const ok = await request("POST", "sso/login", { form: { staff: "saga.nilsson", secret: "saga-sso-demo-only" }, file: THROTTLED });
  assert.equal(ok.status, 303);
  const log = await intranetExec("echo file_get_contents('/tmp/sso-fixture-failed.log');");
  assert.equal(log.stdout, "saga.nilsson\n", "one failure recorded: the wrong secret, not the refusal or the success");
});

test("traceCursor works for the intranet", async () => {
  const cursor = await traceCursor("cmdi-append", "intranet", "vulnerable");
  const marker = `sso-probe-${Date.now()}`;
  const r = await intranetExec(`require "/var/www/src/trace.php"; nordvik_trace("cmdi-append", "vulnerable", "note", "${marker}");`);
  assert.equal(r.code, 0, r.stderr);
  const event = await cursor.next((e) => e["detail"] === marker);
  assert.equal(event["service"], "intranet");
});
