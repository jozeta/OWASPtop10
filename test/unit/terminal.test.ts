import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { renderMarkdown } from "../../presenter/src/content/render.ts";
import { readFileSync } from "node:fs";
import { BUSY_TYPING, TYPE_TIMEOUT_MS, TerminalBusyError, TerminalTextError, createKeysClient, validateTerminalText } from "../../presenter/src/terminal.ts";

test("validateTerminalText accepts ordinary commands, tabs and non-ASCII text", () => {
  assert.equal(validateTerminalText("ls -la"), "ls -la");
  assert.equal(validateTerminalText("a\tb"), "a\tb");
  assert.equal(validateTerminalText("echo åäö"), "echo åäö");
  assert.equal(validateTerminalText("echo Í£ \u{1F600}"), "echo Í£ \u{1F600}", "a valid surrogate pair is fine");
  assert.equal(validateTerminalText("a b"), "a b", "U+00A0 is not a control");
  assert.equal(validateTerminalText("x".repeat(4096)).length, 4096);
});

test("validateTerminalText rejects empty, too long, non-string and control characters", () => {
  for (const bad of ["", "x".repeat(4097), "a\nb", "a\rb", "\u001b[31m", "a\u0000b", "a\u007fb", "a\u0080b", "a\u008db", "a\u009fb", "a\ud800b", "a\udc00", "\ud83d", 5, null, undefined, {}]) {
    assert.throws(() => validateTerminalText(bad), TerminalTextError, JSON.stringify(bad));
  }
});

test("the keys client POSTs { text } as JSON to /send", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  await createKeysClient("http://10.67.0.20:7001", fake).send("id");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "http://10.67.0.20:7001/send");
  assert.equal(calls[0]!.init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string), { text: "id" });
  assert.match(String((calls[0]!.init.headers as Record<string, string>)["content-type"]), /application\/json/);
});

test("the keys client validates before sending and reports a failing service", async () => {
  let called = false;
  const ok = (async () => {
    called = true;
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  await assert.rejects(createKeysClient("http://k", ok).send("a\nb"), TerminalTextError);
  assert.equal(called, false);
  const down = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
  await assert.rejects(createKeysClient("http://k", down).send("id"), (e: Error) => !(e instanceof TerminalTextError) && /500/.test(e.message));
  const refused = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  await assert.rejects(createKeysClient("http://k", refused).send("id"), /keys service/i);
});

test("the keys client posts type and stop bodies", async () => {
  const bodies: unknown[] = [];
  const fake = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const keys = createKeysClient("http://k", fake);
  await keys.type("id", { instant: false });
  await keys.stop();
  assert.deepEqual(bodies, [{ text: "id", type: true, instant: false }, { stop: true }]);
  await assert.rejects(keys.type("a\nb", { instant: false }), TerminalTextError);
});

test("a 409 from keys is TerminalBusyError", async () => {
  const busy = (async () => new Response('{"error":"busy"}', { status: 409 })) as unknown as typeof fetch;
  const stopped = (async () => new Response('{"error":"stopped"}', { status: 409 })) as unknown as typeof fetch;
  await assert.rejects(createKeysClient("http://k", busy).type("id", { instant: false }), (e: Error) => e instanceof TerminalBusyError && /busy typing/.test(e.message));
  await assert.rejects(createKeysClient("http://k", busy).send("id"), TerminalBusyError);
  await assert.rejects(createKeysClient("http://k", stopped).type("id", { instant: false }), (e: Error) => e instanceof TerminalBusyError && /stopped/.test(e.message));
});

test("a type request that is not answered is followed by a stop", async () => {
  const bodies: unknown[] = [];
  const fake = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { type?: boolean };
    bodies.push(body);
    if (body.type) throw new DOMException("timed out", "TimeoutError");
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  await assert.rejects(createKeysClient("http://k", fake).type("id", { instant: false }), /keys service/i);
  assert.deepEqual(bodies, [{ text: "id", type: true, instant: false }, { stop: true }]);
});

test("a run id goes with the type and its stop; 200 { running: true } means the command still runs", async () => {
  const bodies: unknown[] = [];
  let answer = new Response(null, { status: 204 });
  const fake = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return answer;
  }) as unknown as typeof fetch;
  const keys = createKeysClient("http://k", fake);
  assert.deepEqual(await keys.type("id", { instant: true, run: "run-12345678" }), { running: false });
  await keys.stop("run-12345678");
  assert.deepEqual(bodies, [{ text: "id", type: true, instant: true, run: "run-12345678" }, { stop: true, run: "run-12345678" }]);
  answer = new Response('{"running":true}', { status: 200 });
  assert.deepEqual(await keys.type("john x", { instant: false }), { running: true });
  // keys.py waits up to 90 s after Enter for the command to end, after up to 15 s of typing.
  assert.ok(TYPE_TIMEOUT_MS >= 110_000, `${TYPE_TIMEOUT_MS}`);
});

test("409 still running (another program is in front) is a TerminalBusyError that says so", async () => {
  const still = (async () => new Response('{"error":"still running"}', { status: 409 })) as unknown as typeof fetch;
  await assert.rejects(createKeysClient("http://k", still).type("id", { instant: false }), (e: Error) => e instanceof TerminalBusyError && e.message === "the command before is still running");
});

test("the page's copy of the 409 texts is the presenter's (it stops a busy run and names a still-running one by them)", () => {
  const copy = readFileSync(new URL("../../presenter/client/terminal-clear.ts", import.meta.url), "utf8");
  assert.ok(copy.includes(`export const BUSY_TYPING = "${BUSY_TYPING}";`));
  const status = readFileSync(new URL("../../presenter/client/send-status.ts", import.meta.url), "utf8");
  assert.ok(status.includes('export const STILL_RUNNING = "the command before is still running";'));
});

test("stop treats 200 { entered: true } (too late) as fine", async () => {
  const late = (async () => new Response('{"entered":true}', { status: 200 })) as unknown as typeof fetch;
  await createKeysClient("http://k", late).stop();
});

// The allowlist key of type mode is a guide step's text; the figure the viewer sees must say the same.
test("every lesson's rendered terminal figure text equals its guide step's text exactly", async () => {
  const catalog = await loadCatalog(new URL("../../content", import.meta.url).pathname, { collector: "127.0.0.1:8091" });
  const unescape = (s: string): string => s.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]!);
  let checked = 0;
  for (const v of catalog.flatMap((c) => c.variants)) {
    const demo = v.steps.find((s) => s.name === "Demo")!;
    const html = renderMarkdown(demo.markdown).__html;
    const shown = [...html.matchAll(/<figure class="cmd" data-where="attacker-terminal"[^>]*><pre><code>([\s\S]*?)<\/code><\/pre>/g)].map((m) => unescape(m[1]!));
    const guided = v.guide.filter((g) => g.where === "attacker-terminal").map((g) => g.text);
    assert.deepEqual(shown, guided, v.meta.id);
    checked += shown.length;
  }
  assert.ok(checked > 20, `checked ${checked} terminal figures`);
});

test("the keys client reads the screen with { screen: true }, keeps at most 64 KiB of it, and refuses an odd answer", async () => {
  const bodies: unknown[] = [];
  let answer: unknown = { text: "\u001b[31mkali\u001b[0m$ " };
  const fake = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const client = createKeysClient("http://10.67.0.20:7001", fake);
  assert.equal(await client.screen(), "\u001b[31mkali\u001b[0m$ ");
  assert.deepEqual(bodies, [{ screen: true }]);
  answer = { text: `${"x".repeat(70_000)}tail` };
  const long = await client.screen();
  assert.equal(long.length, 64 * 1024);
  assert.ok(long.endsWith("tail"));
  for (const odd of [{}, { text: 5 }, null, ["x"]]) {
    answer = odd;
    await assert.rejects(client.screen(), /unexpected answer/);
  }
  const failing = createKeysClient("http://10.67.0.20:7001", (async () => new Response("{}", { status: 502 })) as unknown as typeof fetch);
  await assert.rejects(failing.screen(), /answered 502/);
});

test("the keys client clears the pane with { clear: true }; 409 still running or busy is a TerminalBusyError", async () => {
  const bodies: unknown[] = [];
  const fake = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  await createKeysClient("http://k", fake).clear();
  assert.deepEqual(bodies, [{ clear: true }]);
  for (const error of ["still running", "busy"]) {
    const refused = (async () => new Response(JSON.stringify({ error }), { status: 409 })) as unknown as typeof fetch;
    await assert.rejects(createKeysClient("http://k", refused).clear(), TerminalBusyError);
  }
  const failing = (async () => new Response("{}", { status: 502 })) as unknown as typeof fetch;
  await assert.rejects(createKeysClient("http://k", failing).clear(), (e: Error) => !(e instanceof TerminalBusyError) && /502/.test(e.message));
});
