import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { compose, intranetExec, requireService } from "./helpers.ts";

// The LLM lab's model service (plan Task 2): llama.cpp's server on ai, reached by the targets' bounded clients only.
// The Node client's bounds are unit-tested (test/unit/llm-client.test.ts); the PHP client has no unit tier, so its
// bounds are tested here, in the intranet container itself (P-F11), against a stand-in model on its loopback.

const run = promisify(execFile);
const FJORD = "You are Fjord, the customer support assistant in Nordvik's customer portal. Help customers with invoices, deliveries and their account. Keep answers short and friendly.";
/** One fixed request: the gate's Fjord system prompt and a first message, as lesson 3's chat sends it. */
const MESSAGES = [
  { role: "system", content: FJORD },
  { role: "user", content: "Hello! When is my invoice NV-2021-0192 due?" },
];

before(() => requireService("llm"));

/** A fetch from inside a container: prints `STATUS <n> <body>` or `FAILED <code>`. */
const nodeFetch = (url: string, ms = 3000) =>
  `fetch(${JSON.stringify(url)},{signal:AbortSignal.timeout(${ms})}).then(async r=>{console.log("STATUS "+r.status+" "+(await r.text()));process.exit(0)},e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`;

test("the portal reaches the model's /health on ai, and the presenter sees it through the portal's /ai-health", async () => {
  const direct = await compose("exec", "-T", "portal", "node", "-e", nodeFetch("http://10.73.0.10:8080/health"));
  assert.match(direct.stdout, /^STATUS 200 /m, direct.stdout + direct.stderr);
  const probe = await compose("exec", "-T", "presenter", "node", "-e", nodeFetch("http://portal:3000/ai-health"));
  assert.match(probe.stdout, /^STATUS 200 ok$/m, probe.stdout + probe.stderr);
  // The presenter itself is not on ai.
  const blocked = await compose("exec", "-T", "presenter", "node", "-e", nodeFetch("http://10.73.0.10:8080/health"));
  assert.match(blocked.stdout, /^FAILED /m, blocked.stdout);
});

test("the model runs as 65534:65534 with a read-only root, no capabilities, 2 GiB and 64 pids, on ai only, with no published port", async () => {
  const [id] = (await compose("ps", "-q", "llm")).stdout.trim().split("\n");
  const [c] = JSON.parse((await run("docker", ["inspect", id!])).stdout) as {
    Config: { User: string };
    HostConfig: { ReadonlyRootfs: boolean; CapDrop: string[] | null; CapAdd: string[] | null; Memory: number; PidsLimit: number; PortBindings: Record<string, unknown> | null; SecurityOpt: string[] | null };
    NetworkSettings: { Networks: Record<string, { IPAddress: string }> };
  }[];
  assert.equal(c!.Config.User, "65534:65534");
  assert.equal(c!.HostConfig.ReadonlyRootfs, true);
  assert.deepEqual(c!.HostConfig.CapDrop, ["ALL"]);
  assert.ok(!c!.HostConfig.CapAdd?.length);
  assert.ok(c!.HostConfig.SecurityOpt?.includes("no-new-privileges:true"));
  assert.equal(c!.HostConfig.Memory, 2 * 1024 ** 3);
  assert.equal(c!.HostConfig.PidsLimit, 64);
  assert.ok(!Object.keys(c!.HostConfig.PortBindings ?? {}).length);
  const nets = Object.entries(c!.NetworkSettings.Networks).map(([n, v]) => `${n.replace(/^.*_/, "")} ${v.IPAddress}`);
  assert.deepEqual(nets, ["ai 10.73.0.10"]);
  // It writes nothing: the root is read-only for nobody, and the weights are read-only for everyone.
  const write = await compose("exec", "-T", "llm", "sh", "-c", "touch /models/x 2>&1; touch /app/x 2>&1; ls -ln /models");
  assert.match(write.stdout, /Read-only file system/);
  assert.match(write.stdout, /-r--r--r-- 1 0 0 1117320736 .* qwen2\.5-1\.5b-instruct-q4_k_m\.gguf/);
});

/** The Node client in the portal container (/app/packages/llm-client, as the lessons import it), one chat request. */
async function nodeChat(messages: unknown, maxTokens: number): Promise<{ content?: string; failed?: string }> {
  const code = `import { llmClient } from "/app/packages/llm-client/src/client.ts";
const r = await llmClient(process.env.LLM_URL).chat({ messages: JSON.parse(process.env.MSGS), maxTokens: ${maxTokens} });
console.log(JSON.stringify(r));`;
  const r = await compose("exec", "-T", "-e", `MSGS=${JSON.stringify(messages)}`, "portal", "node", "--input-type=module", "-e", code);
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!) as { content?: string; failed?: string };
}

/** The PHP client in the intranet container, one chat request: its answer and how long it took. */
async function phpChat(messages: unknown, maxTokens: number, opts: Record<string, unknown> = {}): Promise<{ content?: string; failed?: string; ms: number }> {
  const code = `require "/var/www/src/llm.php"; $t = microtime(true); $r = nordvik_llm_chat(json_decode(${phpString(JSON.stringify(messages))}, true), ${maxTokens}, json_decode(${phpString(JSON.stringify(opts))}, true)); $r["ms"] = (int) round((microtime(true) - $t) * 1000); echo json_encode($r);`;
  const r = await intranetExec(code);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout) as { content?: string; failed?: string; ms: number };
}
/** A PHP single-quoted string literal of `s`. */
const phpString = (s: string) => `'${s.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

test("one fixed request answers byte-identically twice, and the Node and PHP clients get the same reply", async () => {
  const first = await nodeChat(MESSAGES, 80);
  assert.equal(typeof first.content, "string", JSON.stringify(first));
  assert.ok(first.content!.length > 0);
  const second = await nodeChat(MESSAGES, 80);
  assert.equal(second.content, first.content, "temperature 0, seed 42, no prompt cache: the same bytes");
  const php = await phpChat(MESSAGES, 80);
  assert.equal(php.content, first.content, "the PHP client sends the same request");
});

// The PHP client's bounds, against a stand-in model on the intranet's loopback (php -S, one request at a time).
const FAKE_DIR = "/tmp/llm-test";
const FAKE = "http://127.0.0.1:18990";
const ROUTER = `<?php
$body = json_decode((string) file_get_contents('php://input'), true);
$q = $body['messages'][0]['content'] ?? '';
header('Content-Type: application/json');
if ($q === 'slow') { sleep(3); }
if ($q === 'loading') { http_response_code(503); echo '{"error":{"code":503,"message":"Loading model"}}'; return; }
if ($q === 'garbage') { echo 'not json'; return; }
if ($q === 'huge') { echo str_repeat(' ', 70000); return; }
$fields = ['temperature' => $body['temperature'], 'seed' => $body['seed'], 'max_tokens' => $body['max_tokens'], 'cache_prompt' => $body['cache_prompt'], 'keys' => array_keys($body)];
$content = $q === 'long' ? str_repeat("\\u{e9}", 3000) : json_encode($fields);
echo json_encode(['choices' => [['message' => ['role' => 'assistant', 'content' => $content]]]]);
`;

/** Stops the stand-in (no pkill in the image: the process whose command line is the server's). */
const stopFake = () =>
  intranetExec(`foreach (glob("/proc/[0-9]*/cmdline") as $f) { $pid = (int) explode("/", $f)[2]; $c = @file_get_contents($f); if ($pid !== getmypid() && $c !== false && str_starts_with($c, "php\\0-S\\0" . "127.0.0.1:18990")) posix_kill($pid, 15); }`);

before(async () => {
  await stopFake();
  const put = await intranetExec(`@mkdir("${FAKE_DIR}", 0700); file_put_contents("${FAKE_DIR}/router.php", base64_decode("${Buffer.from(ROUTER).toString("base64")}"));`);
  assert.equal(put.code, 0, put.stderr);
  await compose("exec", "-d", "-T", "intranet", "php", "-S", "127.0.0.1:18990", `${FAKE_DIR}/router.php`);
  for (let i = 0; i < 50; i++) {
    const up = await intranetExec(`echo @fsockopen("127.0.0.1", 18990) ? "up" : "no";`);
    if (up.stdout === "up") return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail("the stand-in model did not start");
});
after(async () => {
  await stopFake();
  await intranetExec(`array_map("unlink", glob("${FAKE_DIR}/*")); @rmdir("${FAKE_DIR}");`);
});

const ONE = (q: string) => [{ role: "user", content: q }];

test("PHP: the fixed fields in the gate's order, max_tokens clamped to 400", async () => {
  const r = await phpChat(ONE("echo"), 5000, { url: FAKE });
  assert.deepEqual(JSON.parse(r.content!), { temperature: 0, seed: 42, max_tokens: 400, cache_prompt: false, keys: ["messages", "temperature", "seed", "max_tokens", "cache_prompt"] });
  assert.equal((JSON.parse((await phpChat(ONE("echo"), 0, { url: FAKE })).content!) as { max_tokens: number }).max_tokens, 1);
});

test("PHP: a body over 16 KiB is too-long, refused before anything is sent", async () => {
  const r = await phpChat(ONE("x".repeat(16_400)), 10, { url: "http://127.0.0.1:1" });
  assert.equal(r.failed, "too-long");
  assert.ok(r.ms < 200, `${r.ms} ms`);
});

test("PHP: the reply is cut at 4 KiB of UTF-8 on a character boundary", async () => {
  const r = await phpChat(ONE("long"), 10, { url: FAKE });
  assert.equal(Buffer.byteLength(r.content!), 4096);
  assert.equal(r.content, "é".repeat(2048));
});

test("PHP: down for a refused connection, an unset or malformed URL and a 503; bad-answer for anything but a completion", async () => {
  assert.equal((await phpChat(ONE("hi"), 10, { url: "http://127.0.0.1:1" })).failed, "down");
  assert.equal((await phpChat(ONE("hi"), 10, { url: "http://intranet:8080" })).failed, "down");
  assert.equal((await phpChat(ONE("loading"), 10, { url: FAKE })).failed, "down");
  assert.equal((await phpChat(ONE("garbage"), 10, { url: FAKE })).failed, "bad-answer");
  assert.equal((await phpChat(ONE("huge"), 10, { url: FAKE })).failed, "bad-answer", "an answer over 64 KiB is never read in full");
});

test("PHP: silence past the deadline is timeout", async () => {
  const r = await phpChat(ONE("slow"), 10, { url: FAKE, timeout_ms: 500 });
  assert.equal(r.failed, "timeout");
  assert.ok(r.ms >= 450 && r.ms < 1500, `${r.ms} ms`);
  // The stand-in is single-threaded: let it finish the slow answer before the next test.
  await new Promise((resolve) => setTimeout(resolve, 3000));
});

test("PHP: one request in flight across the intranet's processes, eight waiting, the next busy at once", async () => {
  // One process holds the turn for 1.5 s; nine more ask meanwhile. Eight wait and then each finds the (refused) model
  // down; the ninth finds no place in the queue and is busy at once.
  const dir = `${FAKE_DIR}/turns`;
  const hold = `require "/var/www/src/llm.php"; @mkdir("${dir}", 0700, true); $f = fopen("${dir}/slot", "c"); flock($f, LOCK_EX); usleep(1500000);`;
  const call = `require "/var/www/src/llm.php"; $t = microtime(true); $r = nordvik_llm_chat([["role" => "user", "content" => "hi"]], 10, ["url" => "http://127.0.0.1:1", "timeout_ms" => 5000, "lock_dir" => "${dir}"]); echo ($r["failed"] ?? "content") . " " . (int) round((microtime(true) - $t) * 1000) . "\\n";`;
  const script = `php -r '${hold}' & sleep 0.3; for i in 1 2 3 4 5 6 7 8; do php -r '${call}' & sleep 0.05; done; sleep 0.2; php -r '${call}'; wait`;
  const r = await compose("exec", "-T", "intranet", "sh", "-c", script);
  const lines = r.stdout.trim().split("\n").map((l) => l.split(" ")).map(([what, ms]) => ({ what: what!, ms: Number(ms) }));
  assert.equal(lines.length, 9, r.stdout + r.stderr);
  const busy = lines.filter((l) => l.what === "busy");
  assert.equal(busy.length, 1, r.stdout);
  assert.ok(busy[0]!.ms < 300, `busy after ${busy[0]!.ms} ms`);
  const down = lines.filter((l) => l.what === "down");
  assert.equal(down.length, 8, r.stdout);
  for (const l of down) assert.ok(l.ms >= 700, `a waiter got its turn after ${l.ms} ms, before the holder let go`);
});

test("PHP: a waiter whose deadline passes before its turn is busy", async () => {
  const dir = `${FAKE_DIR}/turns-2`;
  const hold = `@mkdir("${dir}", 0700, true); $f = fopen("${dir}/slot", "c"); flock($f, LOCK_EX); usleep(1500000);`;
  const call = `require "/var/www/src/llm.php"; $t = microtime(true); $r = nordvik_llm_chat([["role" => "user", "content" => "hi"]], 10, ["url" => "http://127.0.0.1:1", "timeout_ms" => 400, "lock_dir" => "${dir}"]); echo ($r["failed"] ?? "content") . " " . (int) round((microtime(true) - $t) * 1000) . "\\n";`;
  const r = await compose("exec", "-T", "intranet", "sh", "-c", `php -r '${hold}' & sleep 0.3; php -r '${call}'; wait`);
  const [what, ms] = r.stdout.trim().split(" ");
  assert.equal(what, "busy", r.stdout + r.stderr);
  assert.ok(Number(ms) >= 350 && Number(ms) < 1000, `${ms} ms`);
});
