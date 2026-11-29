import { test } from "node:test";
import assert from "node:assert/strict";
import { TerminalBusyError, TerminalTextError, createKeysClient, validateTerminalText } from "../../presenter/src/terminal.ts";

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
