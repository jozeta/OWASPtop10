import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { ORIGINS, compose } from "./helpers.ts";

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

test("the shell in the tmux session has a UTF-8 locale", async () => {
  const script = 'pid=$(tmux display -p -t attack "#{pane_pid}"); tr "\\0" "\\n" < /proc/$pid/environ | grep "^LANG="';
  const r = await compose("exec", "-T", "attacker", "sh", "-c", script);
  assert.match(r.stdout, /^LANG=C\.UTF-8$/m);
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

test("the attacker box runs as a non-root user", async () => {
  const r = await compose("exec", "-T", "attacker", "id", "-un");
  assert.equal(r.stdout.trim(), "kali");
});

test("the attacker can reach the shop and perform the SQL injection login bypass", async () => {
  const r = await compose(
    "exec", "-T", "attacker", "curl", "-s", "-m", "5", "-X", "POST", "http://shop:3000/v/sqli-auth-bypass/vulnerable/login",
    "--data-urlencode", "username=admin' -- -", "-d", "password=x",
  );
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Signed in as admin/);
});

test("the entrypoint refuses to start without a specific bind address", async () => {
  const exitCode = (env: string[]) =>
    new Promise<number>((resolve) => {
      execFile("docker", ["run", "--rm", ...env, "owasptop10-attacker"], { timeout: 30_000 }, (err) => resolve(err ? ((err as { code?: number }).code ?? 1) : 0));
    });
  assert.equal(await exitCode([]), 64);
  assert.equal(await exitCode(["-e", "ATTACKER_BIND=0.0.0.0"]), 64);
});
