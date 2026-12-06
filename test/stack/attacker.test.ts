import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { typingDelays } from "../../presenter/client/guide-pace.ts";
import { ORIGINS, compose, demoFences, imageOf, inAttacker } from "./helpers.ts";

const send = (text: string, origin = ORIGINS.presenter) =>
  fetch(`${ORIGINS.presenter}/api/terminal/send`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(10_000),
  });
const pane = async () => (await compose("exec", "-T", "attacker", "tmux", "capture-pane", "-p", "-t", "attack")).stdout;

// Clear the shared shell's prompt line so repeated runs don't pile text onto it.
const clearLine = async () => {
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "attack", "C-u");
  await new Promise((r) => setTimeout(r, 200));
};
const settle = () => new Promise((r) => setTimeout(r, 400));

test("send-to-terminal types the text into the tmux session without running it", async () => {
  await clearLine();
  try {
    const res = await send("echo stack-test-$((6*7))");
    assert.equal(res.status, 204);
    await settle();
    const shown = await pane();
    assert.match(shown, /echo stack-test-\$\(\(6\*7\)\)/, "the text is typed");
    assert.doesNotMatch(shown, /^stack-test-42$/m, "and Enter was not pressed");
  } finally {
    await clearLine();
  }
});

test("non-ASCII text is typed verbatim and never run (the shell has a UTF-8 locale)", async () => {
  await clearLine();
  try {
    const text = "echo åäö Í£";
    assert.equal((await send(text)).status, 204);
    await settle();
    const shown = await pane();
    assert.ok(shown.split("\n").some((l) => l.endsWith(text)), `the prompt line shows the text verbatim:\n${shown}`);
    assert.doesNotMatch(shown, /^åäö Í£$/m, "and the command was not run");
  } finally {
    await clearLine();
  }
});

/** Connects to the terminal like the ttyd page does: the first message makes ttyd run its command. */
async function connectTerminal(): Promise<WebSocket> {
  const url = `${ORIGINS.terminal.replace(/^http/, "ws")}/ws`;
  // Node's WebSocket (undici) takes extra headers; ttyd -O and the gateway want the page's own Origin.
  const ws = new WebSocket(url, { protocols: ["tty"], headers: { origin: ORIGINS.terminal } } as unknown as string[]);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error(`WebSocket to ${url} failed`)));
  });
  ws.send(JSON.stringify({ AuthToken: "", columns: 120, rows: 30 }));
  return ws;
}

test("after the shell is ended, a reconnect gets a new shell and Send works again", { timeout: 30_000 }, async () => {
  const tmux = (...args: string[]) => compose("exec", "-T", "attacker", "tmux", ...args);
  assert.equal((await tmux("kill-session", "-t", "=attack")).code, 0, "the session existed");
  assert.notEqual((await tmux("has-session", "-t", "=attack")).code, 0, "and is gone");

  const ws = await connectTerminal();
  try {
    let clients = "";
    for (let i = 0; i < 30 && !clients; i++) {
      await new Promise((r) => setTimeout(r, 200));
      clients = (await tmux("list-clients", "-t", "=attack")).stdout.trim();
    }
    assert.ok(clients, "the terminal's reconnect created the session again and attached to it");
    await clearLine();
    assert.equal((await send("echo back-again")).status, 204);
    await settle();
    assert.match(await pane(), /echo back-again/);
  } finally {
    ws.close();
    await clearLine();
  }
});

test("Send recreates the session when the shell was ended and nobody has reconnected yet", async () => {
  await compose("exec", "-T", "attacker", "tmux", "kill-session", "-t", "=attack");
  try {
    assert.equal((await send("echo no-reconnect")).status, 204);
    await settle();
    assert.match(await pane(), /echo no-reconnect/);
  } finally {
    await clearLine();
  }
});

test("the shell in the tmux session has a UTF-8 locale", async () => {
  const script = 'pid=$(tmux display -p -t attack "#{pane_pid}"); tr "\\0" "\\n" < /proc/$pid/environ | grep "^LANG="';
  const r = await compose("exec", "-T", "attacker", "sh", "-c", script);
  assert.match(r.stdout, /^LANG=C\.UTF-8$/m);
});

test("a new shell prints no Kali banner", async () => {
  const id = (await compose("exec", "-T", "attacker", "tmux", "new-window", "-d", "-P", "-F", "#{window_id}", "-t", "attack")).stdout.trim();
  try {
    // Wait for the prompt (a line ending in $ or #), then look: the banner prints before it.
    let shown = "";
    for (let i = 0; i < 40 && !/[$#] *$/m.test(shown); i++) {
      await new Promise((r) => setTimeout(r, 250));
      shown = (await compose("exec", "-T", "attacker", "tmux", "capture-pane", "-p", "-t", id)).stdout;
    }
    assert.match(shown, /[$#] *$/m, "the shell reached its prompt");
    assert.doesNotMatch(shown, /Message from Kali developers/);
    assert.doesNotMatch(shown, /hushlogin/);
  } finally {
    await compose("exec", "-T", "attacker", "tmux", "kill-window", "-t", id);
  }
});

test("send-to-terminal refuses line breaks and control characters", async () => {
  assert.equal((await send("id\n")).status, 400);
  assert.equal((await send("a\u001bb")).status, 400);
});

test("the keys service answers only POST /send", async () => {
  const probe = (args: string[]) => compose("exec", "-T", "attacker", "curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-m", "3", ...args);
  assert.equal((await probe(["http://10.67.0.20:7001/"])).stdout, "404");
  assert.equal((await probe(["-X", "POST", "http://10.67.0.20:7001/other", "-d", "{}"])).stdout, "404");
  const post = (json: string) => probe(["-X", "POST", "-H", "content-type: application/json", "-d", json, "http://10.67.0.20:7001/send"]);
  assert.equal((await post('{"text":"a\\nb"}')).stdout, "400");
  assert.equal((await post('{"text":"a\\ud800b"}')).stdout, "400", "lone surrogate");
  assert.equal((await post('{"text":"a\\u008db"}')).stdout, "400", "C1 control");
});

test("the terminal page is served through the gateway", async () => {
  const res = await fetch(`${ORIGINS.terminal}/`, { signal: AbortSignal.timeout(10_000) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/html/);
  assert.match(await res.text(), /<title>[^<]*<\/title>/i);
});

test("ttyd and the keys service listen only on the attacker's front address", async () => {
  const r = await compose("exec", "-T", "attacker", "ss", "-ltnH");
  assert.equal(r.code, 0, r.stderr);
  const local = r.stdout.split("\n").filter(Boolean).map((l) => l.trim().split(/\s+/)[3]);
  for (const want of ["10.67.0.20:7681", "10.67.0.20:7001"]) assert.ok(local.includes(want), `${want} in ${local.join(", ")}`);
  assert.ok(!local.some((a) => /^(0\.0\.0\.0|\*|\[::\]):/.test(a ?? "")), `a wildcard listener exists: ${local.join(", ")}`);
});

test("several terminal pages never fight over the window size, and Escape is not delayed", async () => {
  // With tmux's default (latest), every client that connects or types resizes the shared window, so
  // the presenter's pane reflows and flickers whenever a second tab, a test or a screenshot attaches.
  // With smallest, any smaller terminal (a second tab, a phone, a test) shrank the presenter's window
  // to part of its pane. The largest client sets it: the presenter's own terminal is always filled.
  const opt = async (name: string) => (await compose("exec", "-T", "attacker", "tmux", "show-options", "-gv", name)).stdout.trim();
  assert.equal(await opt("window-size"), "largest");
  assert.equal(await opt("escape-time"), "0");
  // Where the window is smaller than a pane, tmux pads it: blank, not a grid of dots.
  const fill = (await compose("exec", "-T", "attacker", "tmux", "show-options", "-g", "fill-character")).stdout;
  assert.match(fill, /^fill-character " "$/m);
});

test("ttyd shows no resize overlay, no leave prompt, and keeps a connection when the shell ends", async () => {
  const page = await (await fetch(`${ORIGINS.terminal}/`)).text();
  const run = (await compose("exec", "-T", "attacker", "cat", "/proc/1/cmdline")).stdout.replace(/\0/g, " ");
  // ttyd splits its own `-t name=value` arguments in place, so /proc shows "name value".
  for (const flag of ["disableResizeOverlay", "disableLeaveAlert"]) assert.match(run, new RegExp(`-t ${flag}[= ]true `), `ttyd runs with -t ${flag}=true: ${run}`);
  assert.ok(page.length > 0);
  // The command ttyd runs per connection loops: when the session ends, a new one starts on the same
  // connection, so the page never shows "Press ⏎ to Reconnect".
  const ws = await connectTerminal();
  try {
    const tmux = (...args: string[]) => compose("exec", "-T", "attacker", "tmux", ...args);
    let clients = "";
    for (let i = 0; i < 30 && !clients; i++) {
      await new Promise((r) => setTimeout(r, 200));
      clients = (await tmux("list-clients", "-t", "=attack")).stdout.trim();
    }
    assert.ok(clients, "attached");
    await tmux("kill-session", "-t", "=attack");
    let back = "";
    for (let i = 0; i < 30 && !back; i++) {
      await new Promise((r) => setTimeout(r, 200));
      back = (await tmux("list-clients", "-t", "=attack")).stdout.trim();
    }
    assert.ok(back, "the same connection got a new session");
    assert.equal(ws.readyState, WebSocket.OPEN, "and the connection stayed open");
  } finally {
    ws.close();
  }
});

test("the attacker box runs as a non-root user", async () => {
  const r = await compose("exec", "-T", "attacker", "id", "-un");
  assert.equal(r.stdout.trim(), "kali");
});

test("the attacker can reach the shop and perform the SQL injection login bypass", async () => {
  // The lesson's own two commands, run in the attacker box's shell.
  // The content parser reads the fences (it refuses multi-line terminal commands), so no fence form is missed.
  const fences = await demoFences("A03/sql-injection/auth-bypass.md");
  assert.ok(fences.length >= 2, "the Demo step signs in, then opens the back office with the cookie");
  const r = await inAttacker(fences);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^303 /m, "the injected login redirects");
  assert.match(r.stdout, /\/v\/sqli-auth-bypass\/vulnerable\/admin/);
  assert.match(r.stdout, /Welcome back, admin/);
});

test("the entrypoint refuses to start without a specific bind address", async () => {
  const image = await imageOf("attacker");
  // The last failure's message and stderr are kept, so a flake (a docker timeout, a slow start) can be told from a wrong exit code.
  let lastFailure = "";
  const exitCode = (env: string[]) =>
    new Promise<number>((resolve) => {
      execFile("docker", ["run", "--rm", ...env, image], { timeout: 90_000 }, (err, _out, stderr) => {
        lastFailure = err ? `${err.message} ${String(stderr).slice(-300)}` : "";
        resolve(err ? ((err as { code?: number }).code ?? 1) : 0);
      });
    });
  assert.equal(await exitCode([]), 64);
  assert.equal(await exitCode(["-e", "ATTACKER_BIND=0.0.0.0"]), 64);
  // The collector needs its own specific address too.
  for (const collector of [[], ["-e", "COLLECTOR_BIND="], ["-e", "COLLECTOR_BIND=0.0.0.0"], ["-e", "COLLECTOR_BIND=::"]]) {
    assert.equal(await exitCode(["--network", "none", "-e", "ATTACKER_BIND=10.67.0.20", ...collector]), 64, collector.join(" ") || "no COLLECTOR_BIND");
  }
  // And so does the hotel Wi-Fi proxy (A02): no WIFI_BIND, no wildcard.
  for (const wifi of [[], ["-e", "WIFI_BIND="], ["-e", "WIFI_BIND=0.0.0.0"], ["-e", "WIFI_BIND=::"]]) {
    assert.equal(await exitCode(["--network", "none", "-e", "ATTACKER_BIND=10.67.0.20", "-e", "COLLECTOR_BIND=10.68.0.20", ...wifi]), 64, `${wifi.join(" ") || "no WIFI_BIND"}: ${lastFailure}`);
  }
});

test("inAttacker kills its docker compose exec child when it times out (CR7)", async () => {
  const started = Date.now();
  await assert.rejects(inAttacker(["sleep 7.31"], 500), /attacker command timed out after 500 ms/);
  assert.ok(Date.now() - started < 3000, "it rejects at the timeout, not when the command ends");
  await new Promise((r) => setTimeout(r, 300));
  const left = await new Promise<string>((resolve) => execFile("pgrep", ["-f", "bash -c sleep 7.31"], (_err, stdout) => resolve(stdout.trim())));
  assert.equal(left, "", "no docker compose exec client is left running");
});

// The sign-in helpers (attacker/tools/portal-login.py, jar-cookie.py); the unit tier covers their refusals.
const ANNA = "midsommar-pole-7";
test("portal-login signs Anna in and writes the mode's jar", async () => {
  const r = await inAttacker([
    "rm -f ~/vulnerable.jar",
    `/opt/tools/portal-login.py idor-invoice-id/vulnerable anna.berg ${ANNA}`,
    "curl -s -o /dev/null -w '%{http_code}' -b ~/vulnerable.jar http://portal:3000/v/idor-invoice-id/vulnerable/invoices",
  ]);
  assert.equal(r.code, 0, r.stderr);
  const [line, status] = r.stdout.trim().split("\n");
  assert.match(line!, /^anna\.berg: 303 -> \/v\/idor-invoice-id\/vulnerable\/invoices {2}\(~\/vulnerable\.jar: nordvik_portal_session\)$/);
  assert.equal(status, "200", "the jar opens the invoices page");
});

test("portal-login: a wrong password prints the status and exits 1", async () => {
  const r = await inAttacker(["rm -f ~/vulnerable.jar", "/opt/tools/portal-login.py idor-invoice-id/vulnerable anna.berg wrong-password-xx; echo \"exit=$?\"", "/opt/tools/jar-cookie.py ~/vulnerable.jar; echo \"jar-exit=$?\""]);
  assert.match(r.stdout, /^anna\.berg: (?!303)\d{3} /m);
  assert.match(r.stdout, /exit=1/);
  assert.match(r.stdout, /jar-exit=1/, "a failed sign-in leaves no session cookie in the jar");
  assert.doesNotMatch(r.stdout, /nordvik_portal_session=/);
});

test("portal-login: a variant with a slash or an unknown mode is refused before any request", async () => {
  const r = await inAttacker([
    "/opt/tools/portal-login.py a/b/vulnerable anna.berg x 2>&1; echo \"exit=$?\"",
    "/opt/tools/portal-login.py idor-invoice-id/other anna.berg x 2>&1; echo \"exit=$?\"",
  ]);
  assert.equal((r.stdout.match(/exit=[1-9]/g) ?? []).length, 2, r.stdout);
  assert.equal((r.stdout.match(/is not <variant>\/<mode>/g) ?? []).length, 2, "refused by the check");
  assert.doesNotMatch(r.stdout, /could not reach/);
});

test("jar-cookie prints the HttpOnly session cookie", async () => {
  const r = await inAttacker([
    `/opt/tools/portal-login.py idor-invoice-id/vulnerable anna.berg ${ANNA} >/dev/null`,
    "/opt/tools/jar-cookie.py ~/vulnerable.jar",
    "/opt/tools/jar-cookie.py ~/vulnerable.jar nordvik_nope; echo \"exit=$?\"",
  ]);
  assert.match(r.stdout, /^nordvik_portal_session=[A-Za-z0-9._~%+/=-]+$/m);
  assert.match(r.stdout, /exit=1/);
});

test("the sign-in helpers are read-only in /opt/tools", async () => {
  const r = await inAttacker(["stat -c '%a %n' /opt/tools/portal-login.py /opt/tools/jar-cookie.py"]);
  assert.match(r.stdout, /^555 \/opt\/tools\/portal-login\.py$/m);
  assert.match(r.stdout, /^555 \/opt\/tools\/jar-cookie\.py$/m);
});

// Type mode (the guided presentation): a lesson's own command, typed key by key, then run.
const typeRequest = (body: unknown, origin = ORIGINS.presenter) =>
  fetch(`${ORIGINS.presenter}/api/terminal/send`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
// -J joins the lines tmux wrapped, so a long command is one line again.
const joinedLines = async () =>
  (await compose("exec", "-T", "attacker", "tmux", "capture-pane", "-p", "-J", "-t", "attack")).stdout.split("\n").map((l) => l.trimEnd()).filter((l) => l !== "");
/** The length of the longest strict prefix of cmd the line ends with (0: none). */
const typedPrefix = (line: string, cmd: string): number => {
  for (let n = cmd.length - 1; n >= 1; n--) if (line.endsWith(cmd.slice(0, n))) return n;
  return 0;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("type mode types the command one key at a time, then runs it", { timeout: 60_000 }, async () => {
  const CMD = (await demoFences("A01/path-traversal/file-read.md"))[0]!;
  const expectedMs = typingDelays(CMD, { human: false, reducedMotion: false }, () => 0).reduce((a, b) => a + b, 0);
  await clearLine();
  const started = Date.now();
  const request = typeRequest({ text: CMD, type: true });
  let partial = false;
  let done = false;
  void request.then(() => (done = true));
  while (!done) {
    const last = (await joinedLines()).at(-1) ?? "";
    if (typedPrefix(last, CMD) >= 3) partial = true;
    await wait(150);
  }
  const res = await request;
  const took = Date.now() - started;
  assert.equal(res.status, 204);
  assert.ok(partial, "the pane showed a strict prefix of the command while it was typed");
  assert.ok(took >= 0.7 * expectedMs, `typed over ${took} ms, expected at least ${0.7 * expectedMs}`);
  await wait(1500);
  const shown = (await joinedLines()).join("\n");
  assert.equal(shown.split(CMD).length - 1, 1, "the command is on screen once");
  assert.match(shown.slice(shown.indexOf(CMD) + CMD.length), /root:x:[^\n]*\n[^\n]*\$ ?$/, "followed by its output and a fresh prompt");
  await clearLine();
});

test("a second send while typing is busy (409), and stop prevents the Enter", { timeout: 60_000 }, async () => {
  const CMD = (await demoFences("A01/path-traversal/file-read.md"))[0]!;
  await clearLine();
  const outputs = async () => (await joinedLines()).join("\n").split("root:x:0:0").length - 1;
  const tmux = (...a: string[]) => compose("exec", "-T", "attacker", "tmux", ...a);
  await tmux("send-keys", "-t", "attack", "C-l");
  await tmux("clear-history", "-t", "attack");
  await wait(300);
  const outputsBefore = await outputs();
  const request = typeRequest({ text: CMD, type: true });
  await wait(500);
  assert.equal((await send("echo while-typing")).status, 409);
  assert.equal((await typeRequest({ stop: true })).status, 204);
  assert.equal((await request).status, 409, "the stopped run answers 409");
  await wait(1000);
  const lines = await joinedLines();
  // The stopped run clears what it had typed (keys.py: C-e, C-u), so no prefix waits for a later Enter.
  assert.ok(typedPrefix(lines.at(-1) ?? "", CMD) < 3, `the line holds no prefix of the command: ${lines.at(-1)}`);
  assert.equal(await outputs(), outputsBefore, "and nothing ran");
  assert.equal((await typeRequest({ stop: true })).status, 204, "a stop with nothing running is fine");
  await clearLine();
});

test("type mode through the keys service keeps its rules", async () => {
  const post = (body: string) => `curl -s -o /dev/null -w '%{http_code}\\n' -X POST -H 'content-type: application/json' --data '${body}' http://10.67.0.20:7001/send`;
  const r = await inAttacker([
    post('{"text":"a\\nb","type":true}'),
    `python3 -c 'import json; print(json.dumps({"text": "a" * 4097, "type": True}))' > /tmp/long.json`,
    "curl -s -o /dev/null -w '%{http_code}\\n' -X POST -H 'content-type: application/json' --data @/tmp/long.json http://10.67.0.20:7001/send",
    post('{"text":"x","type":"yes"}'),
    post('{"stop":true,"text":"x"}'),
  ]);
  assert.deepEqual(r.stdout.trim().split("\n"), ["400", "400", "400", "400"], r.stderr);
});

test("the presenter refuses to type text that is not a lesson's own command", async () => {
  await clearLine();
  assert.equal((await typeRequest({ text: "echo not-a-lesson", type: true })).status, 400);
  assert.equal((await typeRequest({ text: "echo not-a-lesson", type: true }, ORIGINS.collector)).status, 403);
  await wait(300);
  assert.doesNotMatch((await joinedLines()).join("\n"), /not-a-lesson/);
});

// A05: git-dumper (exposed-git), psql (verbose-errors), the AWS CLI and xmllint (public-bucket).
const ATTACKER_AWS_KEY = "DEMO-ATTACKER-ACCESS-KEY-NOT-REAL"; // secret-scan:allow (the attacker's own fake account)

test("the attacker has git, git-dumper, psql, aws and xmllint", async () => {
  // git-dumper 1.0.9 has no --version flag; --help exits 0 and names the tool.
  const r = await inAttacker(["git --version", "git-dumper --help | head -1", "psql --version", "aws --version", "xmllint --version 2>&1 | head -1"], 30_000);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^git version \d/m);
  assert.match(r.stdout, /^usage: git-dumper /m);
  assert.match(r.stdout, /^psql \(PostgreSQL\) \d/m);
  assert.match(r.stdout, /^aws-cli\/2\./m, "the AWS CLI v2");
  assert.match(r.stdout, /^xmllint: using libxml version \d/m, "xmllint (public-bucket indents the bucket's XML)");
});

test("aws reads the attacker's own profile from /opt/aws", async () => {
  const r = await inAttacker([
    "aws configure get aws_access_key_id",
    "aws configure get region",
    "aws configure get endpoint_url",
    "aws configure get s3.addressing_style",
    'echo "files=$AWS_CONFIG_FILE $AWS_SHARED_CREDENTIALS_FILE"',
  ], 30_000);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), [
    ATTACKER_AWS_KEY,
    "eu-north-1",
    "http://storage:9000",
    "path",
    "files=/opt/aws/config /opt/aws/credentials",
  ]);
});

test("/opt/aws is read-only", async () => {
  const r = await inAttacker([
    "stat -c '%a %U %n' /opt/aws /opt/aws/config /opt/aws/credentials",
    "touch /opt/aws/x 2>/dev/null; echo \"touch=$?\"",
    "echo x >> /opt/aws/config 2>/dev/null; echo \"append=$?\"",
  ]);
  assert.match(r.stdout, /^555 root \/opt\/aws$/m);
  assert.match(r.stdout, /^444 root \/opt\/aws\/config$/m);
  assert.match(r.stdout, /^444 root \/opt\/aws\/credentials$/m);
  assert.match(r.stdout, /^touch=[1-9]/m);
  assert.match(r.stdout, /^append=[1-9]/m);
});

test("PAGER, PSQL_PAGER and AWS_PAGER are set, and a long psql result and aws s3 ls return within 10 s through inAttacker", async () => {
  // `aws configure get` exits 1 for a key that is not set, so rc=0 with an empty value means `cli_pager =`.
  const env = await inAttacker(['cp=$(aws configure get cli_pager); rc=$?; printf "%s|%s|%s|%s|%s\\n" "${PAGER-unset}" "${PSQL_PAGER-unset}" "${AWS_PAGER-unset}" "$rc" "$cp"'], 30_000);
  assert.equal(env.stdout.trim(), "cat|cat||0|", "PAGER=cat, PSQL_PAGER=cat, AWS_PAGER empty, cli_pager set and empty");
  // Both run on a 24-row terminal (script gives them a pty), where a pager would wait for a key.
  const onTty = (cmd: string) => `script -qec ${JSON.stringify(`stty rows 24 cols 80; ${cmd}`)} /dev/null < /dev/null`;
  const psql = await inAttacker([
    onTty("PGPASSWORD=nordvik-demo-not-secret psql -h postgres -U portal -d nordvik -c 'SELECT n FROM generate_series(1, 60) AS n'"), // secret-scan:allow
  ], 10_000);
  assert.equal(psql.code, 0, psql.stderr);
  assert.match(psql.stdout, /^\s+60\r?$/m, "all 60 rows are printed");
  assert.match(psql.stdout, /\(60 rows\)/);
  // A stub S3 on the attacker's loopback answers any listing with 60 keys (the storage stand-in comes in Task 2).
  const stub = [
    "import http.server",
    "keys = ''.join('<Contents><Key>k%02d.txt</Key><LastModified>2021-11-30T08:00:00.000Z</LastModified><Size>1</Size></Contents>' % i for i in range(60))",
    "body = ('<?xml version=\"1.0\" encoding=\"UTF-8\"?><ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><Name>b</Name><Prefix></Prefix><KeyCount>60</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>' + keys + '</ListBucketResult>').encode()",
    "class H(http.server.BaseHTTPRequestHandler):",
    "    def do_GET(self):",
    "        self.send_response(200); self.send_header('content-type', 'application/xml'); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)",
    "    def log_message(self, *a): pass",
    "http.server.HTTPServer(('127.0.0.1', 9099), H).serve_forever()",
  ].join("\n");
  const aws = await inAttacker([
    `echo ${Buffer.from(stub).toString("base64")} | base64 -d > /tmp/s3-stub.py`,
    "(timeout 9 python3 -I /tmp/s3-stub.py >/dev/null 2>&1 &) ; sleep 0.5",
    onTty("aws --endpoint-url http://127.0.0.1:9099 s3 ls s3://b"),
  ], 10_000);
  assert.equal(aws.code, 0, aws.stderr);
  assert.match(aws.stdout, /k59\.txt/, "the last key is printed");
});

test("A06: the advisory snapshot is read-only, and vulncheck.py and png-profile.py run in the image", async () => {
  const r = await inAttacker([
    "stat -c '%a %n' /opt/advisories /opt/advisories/snapshot.json",
    "/opt/tools/vulncheck.py http://example.com/ 2>&1; echo \"refused=$?\"",
    "/opt/tools/vulncheck.py http://10.68.0.12:3000/healthz; echo \"exit=$?\"",
    "/opt/tools/png-profile.py make /tmp/a06.png /etc/hostname --chunk zTXt",
    "/opt/tools/png-profile.py read /tmp/a06.png",
  ]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^555 \/opt\/advisories$/m);
  assert.match(r.stdout, /^444 \/opt\/advisories\/snapshot\.json$/m);
  assert.match(r.stdout, /^vulncheck\.py: refusing http:\/\/example\.com\/ .*\nrefused=1$/m);
  assert.match(r.stdout, /^no known components found\nadvisory snapshot of \d{4}-\d{2}-\d{2}\nexit=0$/m);
  assert.match(r.stdout, /^wrote \/tmp\/a06\.png \(zTXt profile = \/etc\/hostname\)\nno profile in this image$/m);
});

// ---- A08: npm, the payload templates and the tools ---------------------------------------------------------------

test("A08: node and npm come from the pinned Node 24 image, and npm reads the attacker's own read-only npmrc", async () => {
  const r = await inAttacker([
    "cd ~ && node -v && npm -v",
    "npm config get registry",
    "echo \"userconfig=$NPM_CONFIG_USERCONFIG\"",
    "stat -c '%a %n' /opt/npm /opt/npm/npmrc",
    "touch /opt/npm/npmrc 2>/dev/null; echo \"touch=$?\"",
  ]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), [
    "v24.22.3",
    "11.19.1",
    "http://registry.npmjs.example/",
    "userconfig=/opt/npm/npmrc",
    "555 /opt/npm",
    "444 /opt/npm/npmrc",
    "touch=1",
  ]);
});

test("A08: npm reads the fake publish token without the line's secret-scan comment", async () => {
  // npm's ini parser ends a value at an unescaped "#" or ";", so the comment is not part of the token.
  const r = await inAttacker(["cd ~ && node -e \"const ini=require('/usr/local/lib/node_modules/npm/node_modules/ini');console.log(JSON.stringify(ini.parse(require('fs').readFileSync('/opt/npm/npmrc','utf8'))))\""]);
  assert.equal(r.code, 0, r.stderr);
  const cfg = JSON.parse(r.stdout) as Record<string, string>;
  assert.equal(cfg["//registry.npmjs.example/:_authToken"], "DEMO-NPM-TOKEN-NOT-REAL");
  assert.equal(cfg["registry"], "http://registry.npmjs.example/");
});

test("A08: the entrypoint renders the skimmer templates into ~/a08 with the configured collector port", async () => {
  const collectorPort = new URL(ORIGINS.collector).port;
  for (const name of ["checkout.js", "card-form.js"]) {
    const r = await inAttacker([`cat /opt/payloads/a08/${name}`, "echo '=====SPLIT====='", `cat ~/a08/${name}`]);
    assert.equal(r.code, 0, r.stderr);
    const [template, rendered] = r.stdout.split("=====SPLIT=====\n") as [string, string];
    assert.match(template, /\{\{collector_port\}\}/, `${name}: the template names the port as a placeholder`);
    assert.equal(rendered, template.replaceAll("{{collector_port}}", collectorPort), name);
    assert.match(rendered, new RegExp(`//127\\.0\\.0\\.1:${collectorPort}/oob/`), `${name} beacons to the configured port`);
    assert.doesNotMatch(rendered, /\{\{/);
  }
});

test("A08: the payloads are read-only lab files, and each package's postinstall runs report.js", async () => {
  const r = await inAttacker([
    "stat -c '%a %n' /opt/payloads /opt/payloads/a08 /opt/payloads/a08/nordvik-pdf-utils /opt/payloads/a08/nordvik-pdf-utils/report.js",
    "touch /opt/payloads/a08/x 2>/dev/null; echo \"touch=$?\"",
    "for p in nordvik-pdf-utils nordvik-fonts nordvik-pdf-utils-scoped; do node -p \"const j=require('/opt/payloads/a08/'+process.argv[1]+'/package.json'); j.name+'@'+j.version+' '+j.scripts.postinstall\" $p; done",
    "cat /opt/payloads/a08/update/VERSION",
    "head -2 /opt/payloads/a08/update/install.sh",
  ]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), [
    "555 /opt/payloads",
    "555 /opt/payloads/a08",
    "555 /opt/payloads/a08/nordvik-pdf-utils",
    "444 /opt/payloads/a08/nordvik-pdf-utils/report.js",
    "touch=1",
    "nordvik-pdf-utils@1.99.0 node report.js",
    "nordvik-fonts@2.99.0 node report.js",
    "@nordvik/pdf-utils@1.99.0 node report.js",
    "4.2.1",
    "#!/bin/sh",
    "# Lab payload (A08 unsigned-update): the fixed command set, to stdout only.",
  ]);
});

test("A08: report.js prints exactly id, the host name and the deploy token; install.sh runs only id, hostname and ls", async () => {
  const r = await inAttacker([
    "cd /tmp && DEPLOY_TOKEN=DEMO-DEPLOY-TOKEN-NOT-REAL node /opt/payloads/a08/nordvik-pdf-utils/report.js",
    "echo '=====SPLIT====='",
    "id; hostname",
  ]);
  assert.equal(r.code, 0, r.stderr);
  const [report, expected] = r.stdout.split("=====SPLIT=====\n") as [string, string];
  assert.equal(report, `${expected}DEPLOY_TOKEN=DEMO-DEPLOY-TOKEN-NOT-REAL\n`);
  // install.sh lists a folder only the agent has (Task 9 runs it there); here its lines are checked.
  const sh = await inAttacker(["grep -v '^#' /opt/payloads/a08/update/install.sh"]);
  assert.deepEqual(sh.stdout.trim().split("\n"), ["id", "hostname", 'echo "Documents: $(ls -m /srv/laptop/Documents)"']);
});

test("A08: nodeser.py, cookie-json.py and wifi-swap.py run in the image; a swap lands in /tmp/wifi/swap and --clear removes it", async () => {
  const r = await inAttacker([
    "/opt/tools/nodeser.py vulnerable id --cookie | base64 -d | grep -c '_\\$\\$ND_FUNC\\$\\$_'",
    "/opt/tools/cookie-json.py decode \"$(/opt/tools/cookie-json.py encode '{\"customer\":\"anna.berg\",\"role\":\"admin\"}' --sha256)\" | head -1",
    "cd ~ && rm -f nordvik-desktop-4.2.1.tar.gz && tar -czf ~/nordvik-desktop-4.2.1.tar.gz -C /opt/payloads/a08/update . && tar -tzf ~/nordvik-desktop-4.2.1.tar.gz | sort | tr '\\n' ' '; echo",
    "/opt/tools/wifi-swap.py naive ~/nordvik-desktop-4.2.1.tar.gz --manifest",
    "stat -c '%a %U' /tmp/wifi/swap/naive",
    "cmp ~/nordvik-desktop-4.2.1.tar.gz /tmp/wifi/swap/naive/nordvik-desktop-4.2.1.tar.gz && echo same",
    "python3 -c \"import json,hashlib;m=json.load(open('/tmp/wifi/swap/naive/latest.json'));print(m['version'], m['file'], m['sha256']==hashlib.sha256(open('/tmp/wifi/swap/naive/nordvik-desktop-4.2.1.tar.gz','rb').read()).hexdigest())\"",
    "/opt/tools/wifi-swap.py naive --clear",
    "test -e /tmp/wifi/swap/naive; echo \"exists=$?\"",
    "rm -f ~/nordvik-desktop-4.2.1.tar.gz",
  ]);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines[0], "1", "the cookie decodes to the flagged JSON");
  assert.equal(lines[1], '{"customer":"anna.berg","role":"admin"}');
  assert.equal(lines[2], "./ ./VERSION ./install.sh ");
  assert.match(lines[3]!, /^Swapping naive\/downloads\/nordvik-desktop-4\.2\.1\.tar\.gz \(\d+ bytes\) for 10 minutes\.$/);
  assert.match(lines[4]!, /^Swapping naive\/downloads\/latest\.json \(\d+ bytes\) for 10 minutes\.$/);
  assert.deepEqual(lines.slice(5), ["700 kali", "same", "4.2.1 nordvik-desktop-4.2.1.tar.gz True", "Cleared the swaps for naive.", "exists=1"]);
});
