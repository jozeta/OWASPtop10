import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUSY_TYPING, clearTerminal } from "../../presenter/client/terminal-clear.ts";

// The stage's clean terminal (presenter/client/terminal-clear.ts): a clear that meets a run this page doesn't
// know (409 busy: a reloaded or closed tab's) stops any typing and tries once more; a command still running is
// left alone; nothing ever rejects.

interface Call {
  body: unknown;
  keepalive: boolean;
}

function fakeFetch(answers: Response[]): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (_url: string, init: RequestInit) => {
    calls.push({ body: JSON.parse(String(init.body)), keepalive: init.keepalive === true });
    const next = answers.shift();
    if (!next) throw new TypeError("no answer");
    return next;
  }) as unknown as typeof fetch;
  return { fetch: f, calls };
}

const busy = () => new Response(JSON.stringify({ error: BUSY_TYPING }), { status: 409 });

test("a busy clear stops any typing, then tries the clear once more", async () => {
  const { fetch, calls } = fakeFetch([busy(), new Response(null, { status: 204 }), new Response(null, { status: 204 })]);
  await clearTerminal(fetch, 0);
  assert.deepEqual(
    calls.map((c) => c.body),
    [{ clear: true }, { stop: true }, { clear: true }],
  );
});

test("a busy retry is not retried again", async () => {
  const { fetch, calls } = fakeFetch([busy(), new Response(null, { status: 204 }), busy(), new Response(null, { status: 204 })]);
  await clearTerminal(fetch, 0);
  assert.deepEqual(
    calls.map((c) => c.body),
    [{ clear: true }, { stop: true }, { clear: true }],
  );
});

test("a command still running, a 204 or a failure is not retried, and nothing rejects", async () => {
  for (const answer of [new Response(JSON.stringify({ error: "the command before is still running" }), { status: 409 }), new Response(null, { status: 204 }), new Response("{}", { status: 502 })]) {
    const { fetch, calls } = fakeFetch([answer]);
    await clearTerminal(fetch, 0);
    assert.deepEqual(calls.map((c) => c.body), [{ clear: true }]);
  }
  const { fetch } = fakeFetch([]);
  await clearTerminal(fetch, 0); // a network error: resolves
});

test("BUSY_TYPING is the presenter's text", async () => {
  const { BUSY_TYPING: server } = await import("../../presenter/src/terminal.ts");
  assert.equal(BUSY_TYPING, server);
});

test("the stops a closing page sends outlive the page (keepalive)", () => {
  const copy = readFileSync(new URL("../../presenter/client/copy.ts", import.meta.url), "utf8");
  const stopTyping = copy.slice(copy.indexOf("export function stopTerminalTyping"));
  assert.match(stopTyping.slice(0, stopTyping.indexOf("\n}\n")), /keepalive: true/);
  const clear = readFileSync(new URL("../../presenter/client/terminal-clear.ts", import.meta.url), "utf8");
  const stopAny = clear.slice(clear.indexOf("export function stopAnyTyping"));
  assert.match(stopAny.slice(0, stopAny.indexOf("\n}\n")), /keepalive: true/);
});
