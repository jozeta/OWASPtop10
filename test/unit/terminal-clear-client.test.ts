import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUSY_TYPING, CLEAR_BACKOFF_MS, clearTerminal } from "../../presenter/client/terminal-clear.ts";

// The stage's clean terminal (presenter/client/terminal-clear.ts): a clear that meets a run in progress (409 busy)
// waits and tries again for about 3 s, and never stops that run (it may be another tab's live one); a command still
// running or a failure is left alone; a closed stage (its signal aborted) sends nothing more; nothing ever rejects.

function fakeFetch(answers: (() => Response)[]): { fetch: typeof fetch; bodies: unknown[]; signals: (AbortSignal | undefined)[] } {
  const bodies: unknown[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const f = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    signals.push(init.signal ?? undefined);
    const next = answers.shift();
    if (!next) throw new TypeError("no answer");
    return next();
  }) as unknown as typeof fetch;
  return { fetch: f, bodies, signals };
}

const busy = () => new Response(JSON.stringify({ error: BUSY_TYPING }), { status: 409 });
const done = () => new Response(null, { status: 204 });
const instant = { backoffMs: [0, 0, 0, 0] };

test("the backoff waits about 3 s in all", () => {
  assert.deepEqual(CLEAR_BACKOFF_MS, [250, 500, 1000, 1500]);
});

test("a busy clear tries again until it is answered, and never sends a stop", async () => {
  const { fetch, bodies } = fakeFetch([busy, busy, done]);
  await clearTerminal({ fetchImpl: fetch, ...instant });
  assert.deepEqual(bodies, [{ clear: true }, { clear: true }, { clear: true }]);
});

test("a clear that stays busy gives up after the backoff (one try per wait, plus the first)", async () => {
  const { fetch, bodies } = fakeFetch([busy, busy, busy, busy, busy, busy, busy]);
  await clearTerminal({ fetchImpl: fetch, ...instant });
  assert.equal(bodies.length, 5);
  assert.ok(bodies.every((b) => JSON.stringify(b) === '{"clear":true}'));
});

test("a command still running, a 204 or a failure is not retried, and nothing rejects", async () => {
  for (const answer of [() => new Response(JSON.stringify({ error: "the command before is still running" }), { status: 409 }), done, () => new Response("{}", { status: 502 })]) {
    const { fetch, bodies } = fakeFetch([answer]);
    await clearTerminal({ fetchImpl: fetch, ...instant });
    assert.equal(bodies.length, 1);
  }
  const { fetch } = fakeFetch([]);
  await clearTerminal({ fetchImpl: fetch, ...instant }); // a network error: resolves
});

test("an aborted signal (the stage closed or opened again) sends nothing, and stops the retries", async () => {
  const gone = new AbortController();
  gone.abort();
  const first = fakeFetch([done]);
  await clearTerminal({ fetchImpl: first.fetch, ...instant, signal: gone.signal });
  assert.equal(first.bodies.length, 0);
  const later = new AbortController();
  const second = fakeFetch([
    () => {
      later.abort();
      return busy();
    },
    done,
  ]);
  await clearTerminal({ fetchImpl: second.fetch, ...instant, signal: later.signal });
  assert.equal(second.bodies.length, 1, "no retry after the abort");
  assert.equal(second.signals[0], later.signal, "the request itself carries the signal");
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
  const clearFn = clear.slice(clear.indexOf("export async function clearTerminal"));
  assert.doesNotMatch(clearFn, /stopAnyTyping|stop: true/, "a busy clear never stops a run");
});
