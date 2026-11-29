import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createInternalApp, createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import type { TraceEvent } from "../../packages/trace/src/types.ts";
import { listen, makeDeps } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";
import { TerminalTextError } from "../../presenter/src/terminal.ts";

let deps: Deps;
let pub: Running;
let internal: Running;
const resets: unknown[] = [];
const keys: string[] = [];

const event: TraceEvent = { service: "shop", variant: "sqli-auth-bypass", mode: "vulnerable", kind: "sql", detail: "SELECT 1", at: 1 };

before(async () => {
  deps = await makeDeps({
    reset: async (scope) => {
      resets.push(scope);
      return { restarted: ["shop"] };
    },
    sendKeys: async (t) => {
      keys.push(t);
    },
  });
  pub = await listen(createPublicApp(deps));
  internal = await listen(createInternalApp(deps));
});

after(async () => {
  await pub.close();
  await internal.close();
});

const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("every public response carries the security headers", async () => {
  for (const p of ["/", "/nope", "/api/status", "/healthz"]) {
    const r = await fetch(pub.base + p);
    await r.arrayBuffer();
    const csp = r.headers.get("content-security-policy")!;
    for (const d of ["default-src 'self'", "script-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'"]) assert.ok(csp.includes(d), `${p}: ${d}`);
    const frame = /frame-src ([^;]+)/.exec(csp)![1]!.split(" ").sort();
    // Exactly the framed origins: the targets and the terminal, plus the collector's attacker pages
    // (A01) by path only. Never the collector's origin as a whole: its loot page (/) and log
    // (/log.txt) must not load in a presenter frame.
    // Fjordpost Mail (D1) is framed as a whole: its sign-in and inbox open in the Victim pane.
    const { shop, portal, intranet, terminal, collector, mail } = deps.config.origins;
    assert.deepEqual(frame, [shop, portal, intranet, terminal, mail, `${collector}/csrf/`, `${collector}/phish/`].sort());
    assert.deepEqual(frame.filter((f) => f.startsWith(collector)).sort(), [`${collector}/csrf/`, `${collector}/phish/`], `${p}: nothing else of the collector`);
    assert.ok(!frame.includes(collector) && !frame.includes(`${collector}/`), `${p}: the collector's origin is not framable`);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    // CR1: same-origin, not no-referrer: with no-referrer, Fetch-spec browsers (Firefox) send
    // `Origin: null` on same-origin POSTs, and requirePresenterOrigin refuses Reset and Send.
    assert.equal(r.headers.get("referrer-policy"), "same-origin");
    assert.equal(r.headers.get("x-powered-by"), null);
  }
});

test("state-changing routes reject a missing or foreign Origin", async () => {
  for (const path of ["/api/reset", "/api/terminal/send"]) {
    const body = path === "/api/reset" ? { scope: { kind: "all" } } : { text: "id" };
    assert.equal((await post(pub.base, path, body)).status, 403, `${path} no origin`);
    assert.equal((await post(pub.base, path, body, { origin: deps.config.origins.shop })).status, 403, `${path} shop origin`);
    assert.equal((await post(pub.base, path, body, { origin: "null" })).status, 403, `${path} null origin`);
  }
  assert.deepEqual(resets, []);
  assert.deepEqual(keys, []);
});

test("with the presenter origin, reset and send reach the deps", async () => {
  const origin = { origin: deps.config.presenterOrigin };
  const r = await post(pub.base, "/api/reset", { scope: { kind: "service", name: "shop" } }, origin);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { restarted: ["shop"] });
  assert.deepEqual(resets, [{ kind: "service", name: "shop" }]);
  const s = await post(pub.base, "/api/terminal/send", { text: "id" }, origin);
  assert.equal(s.status, 204);
  assert.deepEqual(keys, ["id"]);
  // A line break is refused by the route itself, before the keys service is asked.
  assert.equal((await post(pub.base, "/api/terminal/send", { text: "id\n" }, origin)).status, 400);
  assert.deepEqual(keys, ["id"]);
});

test("bad bodies are 400 and dep failures are 502", async () => {
  const origin = { origin: deps.config.presenterOrigin };
  for (const scope of [{ kind: "service", name: "nope" }, { kind: "variant", id: "nope" }, { kind: "x" }, "all"]) {
    assert.equal((await post(pub.base, "/api/reset", { scope }, origin)).status, 400, JSON.stringify(scope));
  }
  assert.equal((await post(pub.base, "/api/terminal/send", { text: 5 }, origin)).status, 400);
  assert.equal((await post(pub.base, "/api/terminal/send", "{bad", origin)).status, 400);
  const failing = await listen(
    createPublicApp({
      ...deps,
      sendKeys: async () => {
        throw new Error("not available yet");
      },
    }),
  );
  try {
    const r = await post(failing.base, "/api/terminal/send", { text: "x" }, origin);
    assert.equal(r.status, 502);
    assert.match(((await r.json()) as { error: string }).error, /not available yet/);
  } finally {
    await failing.close();
  }
});

test("POST /api/trace does not exist on the public app", async () => {
  assert.equal((await post(pub.base, "/api/trace", event)).status, 404);
});

test("internal app stores valid events, rejects invalid and oversized ones", async () => {
  assert.equal((await post(internal.base, "/api/trace", event)).status, 204);
  assert.deepEqual(deps.traces.recent("sqli-auth-bypass"), [event]);
  assert.equal((await post(internal.base, "/api/trace", { ...event, kind: "bogus" })).status, 400);
  assert.equal((await post(internal.base, "/api/trace", "{bad")).status, 400);
  assert.equal((await post(internal.base, "/api/trace", { ...event, detail: "x".repeat(40_000) })).status, 413);
  assert.equal((await post(internal.base, "/api/trace", { ...event, detail: "x".repeat(9000) })).status, 400, "too long a detail, within the body cap");
  assert.equal(deps.traces.recent("sqli-auth-bypass").length, 1);
  assert.equal((await fetch(internal.base + "/")).status, 404);
});

test("internal app rejects events for unknown variants or another service's variant", async () => {
  const before = deps.traces.recent("sqli-auth-bypass").length;
  const unknown = await post(internal.base, "/api/trace", { ...event, variant: "made-up-variant" });
  assert.equal(unknown.status, 400);
  assert.deepEqual(deps.traces.recent("made-up-variant"), []);
  const forged = await post(internal.base, "/api/trace", { ...event, service: "portal" });
  assert.equal(forged.status, 400);
  // The victim bot may report only for lessons whose Demo has a victim-bot fence; this one has none.
  assert.equal((await post(internal.base, "/api/trace", { ...event, service: "victim", kind: "browser" })).status, 400);
  assert.equal(deps.traces.recent("sqli-auth-bypass").length, before);
});

async function readEvents(url: string, want: number): Promise<{ type: string; text: string }> {
  const ac = new AbortController();
  const r = await fetch(url, { signal: ac.signal });
  const type = r.headers.get("content-type") ?? "";
  const reader = r.body!.getReader();
  let text = "";
  while ((text.match(/\n\n/g)?.length ?? 0) < want) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  ac.abort();
  return { type, text };
}

test("the SSE stream asks nginx not to buffer it", async () => {
  const ac = new AbortController();
  const r = await fetch(`${pub.base}/api/trace/sqli-auth-bypass`, { signal: ac.signal });
  assert.equal(r.headers.get("x-accel-buffering"), "no");
  assert.match(r.headers.get("cache-control") ?? "", /no-cache/);
  ac.abort();
  await r.body?.cancel().catch(() => undefined);
});

test("SSE delivers recent and live events as JSON text, never markup", async () => {
  const xss: TraceEvent = { ...event, detail: "<img src=x onerror=alert(1)>", at: 2 };
  deps.traces.add(xss);
  const live = readEvents(`${pub.base}/api/trace/sqli-auth-bypass`, 3);
  setTimeout(() => deps.traces.add({ ...event, detail: "live", at: 3 }), 150);
  const { type, text } = await live;
  assert.match(type, /^text\/event-stream/);
  const events = text
    .split("\n\n")
    .filter(Boolean)
    .map((b) => JSON.parse(b.replace(/^data: /, "")) as TraceEvent);
  assert.deepEqual(
    events.map((e) => e.detail),
    ["SELECT 1", "<img src=x onerror=alert(1)>", "live"],
  );
});

test("SSE for an unknown variant is 404", async () => {
  assert.equal((await fetch(`${pub.base}/api/trace/nope`)).status, 404);
});

test("a TerminalTextError from the keys client is a 400, not a 502", async () => {
  const origin = { origin: deps.config.presenterOrigin };
  const rejecting = await listen(createPublicApp({ ...deps, sendKeys: async () => { throw new TerminalTextError("bad text"); } }));
  try {
    assert.equal((await post(rejecting.base, "/api/terminal/send", { text: "a" }, origin)).status, 400);
  } finally {
    await rejecting.close();
  }
});

// CR3: the largest event the validator accepts (a 4096-character detail) must fit the body cap in
// every encoding: JSON-escaped controls (6 bytes each), quotes (2) and 3-byte UTF-8 characters.
test("the trace intake takes a worst-case 4096-character detail, JSON-escaped or multi-byte", async () => {
  for (const [what, ch] of [["control characters", "\u0001"], ["quotes", '"'], ["backslashes", "\\"], ["3-byte UTF-8", "€"], ["4-byte UTF-8", "😀"]] as const) {
    const detail = ch.repeat(4096 / ch.length);
    assert.equal(detail.length, 4096);
    const body = JSON.stringify({ ...event, detail });
    assert.ok(Buffer.byteLength(body) > 8192, `${what}: the body is over the old 8 KB cap`);
    const r = await post(internal.base, "/api/trace", body);
    assert.equal(r.status, 204, `${what} (${Buffer.byteLength(body)} bytes)`);
    assert.equal(deps.traces.recent("sqli-auth-bypass").at(-1)?.detail, detail, what);
  }
});

// CR3: Send takes the largest text the validator accepts, as keys.py's MAX_BODY (32 KB) does.
test("Send takes a 4096-character text, quote-heavy or multi-byte", async () => {
  const origin = { origin: deps.config.presenterOrigin };
  for (const [what, ch] of [["quotes", '"'], ["backslashes", "\\"], ["3-byte UTF-8", "€"], ["4-byte UTF-8", "😀"]] as const) {
    const text = ch.repeat(4096 / ch.length);
    const body = JSON.stringify({ text });
    assert.ok(Buffer.byteLength(body) > 8192, `${what}: over the old 8 KB cap`);
    const r = await post(pub.base, "/api/terminal/send", body, origin);
    assert.equal(r.status, 204, `${what} (${Buffer.byteLength(body)} bytes)`);
    assert.equal(keys.at(-1), text, what);
  }
  assert.equal((await post(pub.base, "/api/terminal/send", JSON.stringify({ text: "x".repeat(40_000) }), origin)).status, 413);
});
