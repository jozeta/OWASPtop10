import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { A07_STAFF, ORIGINS, clearIntranetTmp, closeTraceCursors, getPage, intranetExec, median, traceCursor } from "./helpers.ts";

// The intranet's staff single sign-on (targets/intranet/src/sso.php): accounts, sessions, failure
// counters and the shared sign-in handler of the brute-force and spraying modes. The handler runs
// here through a fixture mode (the lessons' own modes have their own stack tests) on a temporary registry passed to nordvik_route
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

const SESSIONS = `/tmp/nordvik-sso-sessions/${VARIANT}-fixed`;

/** Whether the fixture mode's store holds a session file for `sid`. */
async function hasSession(sid: string): Promise<boolean> {
  const r = await intranetExec(`echo file_exists('${SESSIONS}/sess_' . base64_decode('${Buffer.from(sid).toString("base64")}')) ? 'yes' : 'no';`);
  return r.stdout.trim() === "yes";
}

/** The number of session files in the fixture mode's store. */
async function sessionFiles(): Promise<number> {
  const r = await intranetExec(`echo count(glob('${SESSIONS}/sess_*') ?: []);`);
  return Number(r.stdout.trim());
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
    "$counts[] = nordvik_counter_count('sso-test-c', 'key-0', 60);",
    "$counts[] = file_exists('/tmp/nordvik-sso/sso-test-a.json');",
    "echo json_encode($counts);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const [a, a2, b, countA, countB, other, expired, again, bad, keys, newest, first, file] = JSON.parse(r.stdout) as unknown[];
  assert.deepEqual([a, a2, b, countA, countB, other], [1, 2, 1, 2, 1, 0], "two failures in scope a, one in scope b");
  assert.equal(expired, 0, "outside the window nothing counts");
  assert.equal(again, 1, "a new failure starts over");
  assert.equal(bad, "refused", "a scope is a plain name, never a path");
  assert.equal(keys, 500, "at most 500 tracked keys per file, and no shared bucket");
  assert.equal(newest, 0, "a key beyond the 500 is not tracked: it counts as 0, never as someone else's count");
  assert.equal(first, 1, "a tracked key is never pushed out");
  assert.equal(file, true, "one file per scope under /tmp/nordvik-sso");
});

test("a key that is not valid UTF-8 is counted and leaves the other keys intact", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "nordvik_counter_add('sso-test-utf', 'henrik.dahl', 60); nordvik_counter_add('sso-test-utf', 'henrik.dahl', 60);",
    "$bad = nordvik_counter_add('sso-test-utf', hex2bin('fffe'), 60);",
    "$bad2 = nordvik_counter_add('sso-test-utf', hex2bin('fffe'), 60);",
    "$json = json_decode(file_get_contents('/tmp/nordvik-sso/sso-test-utf.json'), true);",
    "echo json_encode([nordvik_counter_count('sso-test-utf', 'henrik.dahl', 60), $bad, $bad2, is_array($json)]);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [2, 1, 2, true], "henrik.dahl keeps 2, the bad key counts on its own, the file stays JSON");
});

test("a flood of long staff IDs keeps a counter file small", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "for ($i = 0; $i < 2000; $i++) { nordvik_counter_add('sso-test-flood', str_repeat('x', 1000) . $i, 60); }",
    "for ($i = 0; $i < 200; $i++) { $n = nordvik_counter_add('sso-test-flood', 'henrik.dahl', 60); }",
    "clearstatcache();",
    "echo json_encode([filesize('/tmp/nordvik-sso/sso-test-flood.json'), $n]);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const [size, added] = JSON.parse(r.stdout) as number[];
  // 500 junk keys with one failure and Henrik's 50: keys are short hashes, whatever was posted.
  assert.ok(size! < 40_000, `the file is ${size} bytes`);
  assert.equal(added, 50, "at most 50 failures kept per key (here a real staff ID, tracked after the flood)");
});

test("500 junk staff IDs never reset a real staff member's count", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "for ($i = 0; $i < 3; $i++) { nordvik_counter_add('sso-test-junk', 'linnea.forsberg', 60); }",
    "for ($i = 0; $i < 600; $i++) { $j = nordvik_counter_add('sso-test-junk', 'junk-' . $i, 60); }",
    "for ($i = 0; $i < 60; $i++) { $l = nordvik_counter_add('sso-test-junk', 'linnea.forsberg', 60); }",
    "echo json_encode([$l, nordvik_counter_count('sso-test-junk', 'linnea.forsberg', 60), $j]);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [50, 50, 0], "Linnea keeps counting (to the cap); junk past the 500 is not tracked");
  const fresh = await intranetExec("require '/var/www/src/app.php'; for ($i = 0; $i < 3; $i++) { nordvik_counter_add('sso-test-junk2', 'linnea.forsberg', 60); } for ($i = 0; $i < 600; $i++) { nordvik_counter_add('sso-test-junk2', 'junk-' . $i, 60); } echo nordvik_counter_count('sso-test-junk2', 'linnea.forsberg', 60);");
  assert.equal(fresh.stdout.trim(), "3", "her 3 failures survive 600 junk IDs");
});

test("a flood of junk staff IDs never counts against a real staff member who has no failures", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "for ($i = 0; $i < 600; $i++) { nordvik_counter_add('sso-test-flood2', 'junk-' . $i, 60); }",
    "$out = [];",
    "foreach (['linnea.forsberg', 'henrik.dahl', 'viktor.strand'] as $u) { $out[] = nordvik_counter_count('sso-test-flood2', $u, 60); }",
    "$out[] = nordvik_counter_count('sso-test-flood2', 'junk-599', 60);",
    "$out[] = nordvik_counter_add('sso-test-flood2', 'junk-700', 60);",
    "for ($i = 0; $i < 5; $i++) { $l = nordvik_counter_add('sso-test-flood2', 'linnea.forsberg', 60); }",
    "$out[] = $l;",
    "$out[] = count(json_decode(file_get_contents('/tmp/nordvik-sso/sso-test-flood2.json'), true));",
    "echo json_encode($out);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [0, 0, 0, 0, 0, 5, 501], "real staff start at 0; untracked junk counts 0; Linnea's own failures count; 500 junk keys plus hers");
});

test("after a flood of 600 junk staff IDs a real staff member signs in, and her own failures still throttle her", async () => {
  const LOCKING = "/tmp/sso-fixture-locking.php";
  const locking = `<?php return nordvik_sso_handler(
    fn (Request $req, string $staff) => nordvik_counter_count('sso-test-lock', strtolower($staff), 900) >= 5 ? new Response(429, 'locked') : null,
    function (Request $req, string $staff): void { nordvik_counter_add('sso-test-lock', strtolower($staff), 900); },
  );`;
  const w = await intranetExec(`require '/var/www/src/app.php'; file_put_contents('${LOCKING}', base64_decode('${Buffer.from(locking).toString("base64")}')); for ($i = 0; $i < 600; $i++) { nordvik_counter_add('sso-test-lock', 'junk-' . $i, 900); }`);
  assert.equal(w.code, 0, w.stderr);
  try {
    const linnea = A07_STAFF.find((s) => s.username === "linnea.forsberg")!;
    const ok = await request("POST", "sso/login", { form: { staff: linnea.username, secret: linnea.secret }, file: LOCKING });
    assert.equal(ok.status, 303, "the flood did not lock her out");
    for (let i = 0; i < 5; i++) assert.equal((await request("POST", "sso/login", { form: { staff: "maja.lindqvist", secret: "wrong" }, file: LOCKING })).status, 200);
    const maja = A07_STAFF.find((s) => s.username === "maja.lindqvist")!;
    const locked = await request("POST", "sso/login", { form: { staff: maja.username, secret: maja.secret }, file: LOCKING });
    assert.equal(locked.status, 429, "five of her own failures lock her");
  } finally {
    await intranetExec(`@unlink('${LOCKING}');`);
  }
});

test("a reservation checks and records an attempt in one step, and a release gives it back", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "$out = [];",
    "for ($i = 0; $i < 7; $i++) { $out[] = nordvik_counter_reserve('sso-test-rsv', 'linnea.forsberg', 60, 5); }",
    "nordvik_counter_release('sso-test-rsv', 'linnea.forsberg');",
    "$out[] = nordvik_counter_count('sso-test-rsv', 'linnea.forsberg', 60);",
    "$out[] = nordvik_counter_reserve('sso-test-rsv', 'linnea.forsberg', 60, 5);",
    "nordvik_counter_release('sso-test-rsv', 'nobody-ever');",
    "echo json_encode($out);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [1, 2, 3, 4, 5, null, null, 4, 5], "five reserved, then refused; a release frees one; releasing an unknown key is harmless");
});

test("beyond the key cap an untracked key is let through uncounted; real staff and tracked keys still count", async () => {
  const code = [
    "require '/var/www/src/app.php';",
    "for ($i = 0; $i < 600; $i++) { nordvik_counter_add('sso-test-cap', 'junk-' . $i, 60); }",
    "$out = [];",
    "for ($i = 0; $i < 7; $i++) { $out[] = nordvik_counter_reserve('sso-test-cap', 'nobody.new', 60, 5); }",
    "$out[] = nordvik_counter_count('sso-test-cap', 'nobody.new', 60);",
    "$out[] = nordvik_counter_reserve('sso-test-cap', 'linnea.forsberg', 60, 5);",
    "$out[] = nordvik_counter_reserve('sso-test-cap', 'junk-0', 60, 5);",
    "echo json_encode($out);",
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [0, 0, 0, 0, 0, 0, 0, 0, 1, 2], "untracked: never refused, never recorded; real staff and tracked keys count as ever");
});

test("the handler's success hook runs only after the right password", async () => {
  const HOOKED = "/tmp/sso-fixture-hooked.php";
  const hooked = `<?php return nordvik_sso_handler(
    fn () => null,
    function (Request $req, string $staff): void { file_put_contents('/tmp/sso-fixture-hooks.log', "failed $staff\n", FILE_APPEND); },
    function (Request $req, string $staff): void { file_put_contents('/tmp/sso-fixture-hooks.log', "passed $staff\n", FILE_APPEND); },
  );`;
  const w = await intranetExec(`@unlink('/tmp/sso-fixture-hooks.log'); file_put_contents('${HOOKED}', base64_decode('${Buffer.from(hooked).toString("base64")}'));`);
  assert.equal(w.code, 0, w.stderr);
  try {
    const linnea = A07_STAFF.find((s) => s.username === "linnea.forsberg")!;
    assert.equal((await request("POST", "sso/login", { form: { staff: linnea.username, secret: "wrong" }, file: HOOKED })).status, 200);
    assert.equal((await request("POST", "sso/login", { form: { staff: linnea.username, secret: linnea.secret }, file: HOOKED })).status, 303);
    const log = await intranetExec("echo file_get_contents('/tmp/sso-fixture-hooks.log');");
    assert.equal(log.stdout, "failed linnea.forsberg\npassed linnea.forsberg\n");
  } finally {
    await intranetExec(`@unlink('${HOOKED}'); @unlink('/tmp/sso-fixture-hooks.log');`);
  }
});

test("the session store gets PHP's garbage collection and a private folder, even one that was there", async () => {
  await clearIntranetTmp();
  const made = await intranetExec(`mkdir('${SESSIONS}', 0777, true); chmod('/tmp/nordvik-sso-sessions', 0777); chmod('${SESSIONS}', 0777);`);
  assert.equal(made.code, 0, made.stderr);
  const code = [
    "require '/var/www/src/app.php';",
    `nordvik_sso_session(new Request('${VARIANT}', 'fixed', '', 'GET', [], []));`,
    "echo json_encode([ini_get('session.gc_probability'), ini_get('session.gc_divisor'), ini_get('session.gc_maxlifetime'), ini_get('session.use_strict_mode'), session_status() === PHP_SESSION_ACTIVE,",
    `substr(sprintf('%o', fileperms('/tmp/nordvik-sso-sessions')), -3), substr(sprintf('%o', fileperms('${SESSIONS}')), -3)]);`,
  ].join(" ");
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ["1", "100", "3600", "0", false, "700", "700"]);
});

test("the signed-in home page shows the account and Sign out, and fits", async () => {
  const signed = await request("POST", "sso/login", { form: { staff: "linnea.forsberg", secret: "Kanelbulle1" } });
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
  assert.match(css, /\.masked \{ font-family: "Nordvik Dots", monospace; \}/);
});

test("the plain intranet still shows henrik.dahl without a sign-in", async () => {
  const r = await getPage(`${ORIGINS.intranet}/`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Signed in as <strong>henrik\.dahl<\/strong> · Systems administrator/);
  assert.doesNotMatch(r.text, /Sign out/);
  assert.equal(r.setCookies.length, 0, "no session for the plain intranet");
});

test("nordvik_sso_handler with no throttle signs in, refuses a wrong secret and signs out", async () => {
  await clearIntranetTmp();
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
  assert.equal(login.sid, "", "no session before a sign-in");
  assert.equal(await sessionFiles(), 0, "the pages before the sign-in store nothing");

  const wrong = await request("POST", "sso/login", { form: { staff: "henrik.dahl", secret: "guess" } });
  assert.equal(wrong.status, 200);
  assert.match(wrong.body, /Wrong staff ID or password\./);
  assert.match(wrong.body, /name="staff"/, "the form again");
  assert.equal(wrong.sid, "", "a wrong secret starts no session");
  const odd = await request("POST", "sso/login", { form: { staff: ["henrik.dahl"], secret: { x: 1 } } });
  assert.equal(odd.status, 200, "fields that are not text are a wrong sign-in, not an error");
  assert.match(odd.body, /Wrong staff ID or password\./);

  const first = await request("POST", "sso/login", { form: { staff: "saga.nilsson", secret: "saga-sso-demo-only" } });
  assert.equal(first.status, 303, first.body);
  assert.match(first.sid, /^[A-Za-z0-9,-]{22,128}$/, "a session in PHP's own id format");
  const perms = await intranetExec(`echo substr(sprintf('%o', fileperms('/tmp/nordvik-sso-sessions')), -3), ' ', substr(sprintf('%o', fileperms('${SESSIONS}')), -3);`);
  assert.equal(perms.stdout.trim(), "700 700", "the session store is private, one folder per variant and mode");

  const ok = await request("POST", "sso/login", { form: { staff: "henrik.dahl", secret: "Fjord-Admin-2019", extra: "ignored" }, sid: first.sid }); // secret-scan:allow
  assert.equal(ok.status, 303, ok.body);
  assert.equal(ok.location, BASE);
  assert.notEqual(ok.sid, first.sid, "a new session id at sign-in");
  assert.match(ok.sid, /^[A-Za-z0-9,-]{22,128}$/);
  assert.equal(await hasSession(first.sid), false, "the session from before the sign-in is gone");

  const home = await request("GET", "", { sid: ok.sid });
  assert.equal(home.status, 200);
  assert.match(home.body, /Signed in as <strong>henrik\.dahl<\/strong>/);
  const old = await request("GET", "", { sid: first.sid });
  assert.equal(old.status, 303, "the id from before the sign-in signs nobody in");
  const again = await request("GET", "sso/login", { sid: ok.sid });
  assert.equal(again.status, 303, "signed in: the sign-in page goes to the directory");
  assert.equal(again.location, BASE);
  const unknown = await request("GET", "it/nothing", { sid: ok.sid });
  assert.equal(unknown.status, 404);

  const planted = await request("GET", "", { sid: "attacker-chosen-session-id-0001" });
  assert.equal(planted.status, 303);
  assert.equal(planted.sid, "", "an unknown id is never adopted, and starts nothing");
  assert.equal(await hasSession("attacker-chosen-session-id-0001"), false);

  assert.equal(await hasSession(ok.sid), true);
  const out = await request("POST", "sso/logout", { sid: ok.sid });
  assert.equal(out.status, 303);
  assert.equal(await hasSession(ok.sid), false, "logout removes the session file");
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
