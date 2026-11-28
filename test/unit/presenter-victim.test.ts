import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createInternalApp, createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { createVictimClient, VICTIM_TIMEOUT_MS } from "../../presenter/src/victim.ts";
import { presenterProbes } from "../../presenter/src/health.ts";
import type { VictimResult, VictimRun } from "../../packages/trace/src/victim.ts";
import type { TraceEvent } from "../../packages/trace/src/types.ts";
import { victimLinkUrl } from "../../presenter/client/victim-link.ts";
import { runResultText } from "../../presenter/client/victim-run.ts";
import { listen, makeDeps, VARS } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

const VICTIM_CONTENT = new URL("../fixtures/content/victim", import.meta.url).pathname;

let deps: Deps;
let pub: Running;
let internal: Running;
let runs: VictimRun[] = [];
let behaviour: (run: VictimRun) => Promise<VictimResult> = async () => ({ ok: true, log: ["the admin opened the support inbox"] });

before(async () => {
  deps = await makeDeps({
    catalog: await loadCatalog(VICTIM_CONTENT, VARS),
    runVictim: (run) => {
      runs.push(run);
      return behaviour(run);
    },
  });
  pub = await listen(createPublicApp(deps));
  internal = await listen(createInternalApp(deps));
});

after(async () => {
  await pub.close();
  await internal.close();
});

beforeEach(() => {
  runs = [];
  behaviour = async () => ({ ok: true, log: ["the admin opened the support inbox"] });
});

const run = (body: unknown, headers: Record<string, string> = { origin: deps.config.presenterOrigin }) =>
  fetch(`${pub.base}/api/victim/run`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

const valid = { variant: "xss-bot", mode: "naive", step: 2, index: 0 };

test("a valid Run calls the victim with the fence's action, the variant and the mode", async () => {
  const r = await run(valid);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, log: ["the admin opened the support inbox"] });
  assert.deepEqual(runs, [{ action: "admin-reads-support", variant: "xss-bot", mode: "naive" }]);
});

test("the second fence carries its path", async () => {
  const r = await run({ ...valid, mode: "fixed", index: 1 });
  assert.equal(r.status, 200);
  assert.deepEqual(runs, [{ action: "erik-follows-link", path: "login?msg=hello", variant: "xss-bot", mode: "fixed" }]);
});

test("a fence index, mode, step or variant the lesson doesn't have is a 400, and the victim is never asked", async () => {
  for (const body of [
    { ...valid, index: 5 },
    { ...valid, index: -1 },
    { ...valid, index: 0.5 },
    { ...valid, index: "0" },
    { ...valid, mode: "bogus" },
    { ...valid, variant: "xss-link", mode: "naive" }, // naive is not in that lesson's modes
    { ...valid, variant: "xss-link", mode: "vulnerable" }, // and it has no victim-bot fence
    { ...valid, step: 3 },
    { ...valid, step: "2" },
    { ...valid, variant: "nope" },
    { ...valid, variant: "constructor" },
    { variant: "xss-bot" },
    [],
  ]) {
    const r = await run(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(typeof ((await r.json()) as { error?: unknown }).error, "string");
  }
  assert.deepEqual(runs, []);
});

test("Run requires the presenter's exact Origin; a page on a target port is refused", async () => {
  assert.equal((await run(valid, {})).status, 403, "no Origin");
  assert.equal((await run(valid, { origin: "http://127.0.0.1:8081" })).status, 403, "the shop's origin (same-site)");
  assert.equal((await run(valid, { origin: deps.config.origins.collector })).status, 403, "the collector's origin");
  assert.equal((await run(valid, { origin: "null" })).status, 403, "null");
  assert.deepEqual(runs, []);
});

test("a busy victim is a 409; any other failure is a 502 with only the generic text", async () => {
  behaviour = async () => {
    throw Object.assign(new Error("already running admin-reads-support"), { status: 409 });
  };
  const busy = await run(valid);
  assert.equal(busy.status, 409);
  assert.deepEqual(await busy.json(), { error: "the victim is busy" });

  behaviour = async () => {
    throw new Error("<script>secret internals</script>");
  };
  const failed = await run(valid);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "the victim browser isn't reachable" });
});

test("the intake takes the victim's trace for a lesson with a victim-bot fence, not for one without", async () => {
  const ev: TraceEvent = { service: "victim", variant: "xss-bot", mode: "naive", kind: "browser", detail: "admin's browser: GET http://shop:3000/v/xss-bot/naive/support → 200", at: 1 };
  const post = (e: TraceEvent) => fetch(`${internal.base}/api/trace`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(e) });
  assert.equal((await post(ev)).status, 204);
  assert.deepEqual(deps.traces.recent("xss-bot"), [ev]);
  assert.equal((await post({ ...ev, variant: "xss-link", mode: "vulnerable" })).status, 400);
  assert.deepEqual(deps.traces.recent("xss-link"), []);
  // The owner still may: the shop for its own lessons.
  assert.equal((await post({ ...ev, service: "shop", variant: "xss-link", mode: "vulnerable", kind: "note" })).status, 204);
  // And no one else.
  assert.equal((await post({ ...ev, service: "portal" })).status, 400);
});

// ---- createVictimClient ----

const sample: VictimRun = { action: "admin-reads-support", variant: "xss-bot", mode: "vulnerable" };

test("the client POSTs the run as JSON to <url>/run, with a 30 s timeout, and returns the result", async () => {
  let seen: { url: string; init: RequestInit | undefined } | null = null;
  const fake = (async (url: string, init?: RequestInit) => {
    seen = { url, init };
    return Response.json({ ok: true, log: ["one", "two"] });
  }) as unknown as typeof fetch;
  const result = await createVictimClient("http://10.68.0.14:7002", fake)(sample);
  assert.deepEqual(result, { ok: true, log: ["one", "two"] });
  assert.equal(seen!.url, "http://10.68.0.14:7002/run");
  assert.equal(seen!.init?.method, "POST");
  assert.equal(new Headers(seen!.init?.headers).get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(seen!.init?.body)), sample);
  assert.equal(seen!.init?.redirect, "error");
  assert.ok(seen!.init?.signal instanceof AbortSignal);
  assert.equal(VICTIM_TIMEOUT_MS, 30_000);
});

test("an unreachable or hanging victim is 'the victim browser isn't reachable'", async () => {
  const down = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  await assert.rejects(createVictimClient("http://10.68.0.14:7002", down)(sample), { message: "the victim browser isn't reachable" });
  const hang = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    })) as unknown as typeof fetch;
  await assert.rejects(createVictimClient("http://10.68.0.14:7002", hang, 30)(sample), { message: "the victim browser isn't reachable" });
});

test("a 409 from the victim is an error with status 409; another status is a plain error", async () => {
  const busy = (async () => Response.json({ error: "busy" }, { status: 409 })) as unknown as typeof fetch;
  await assert.rejects(createVictimClient("http://v", busy)(sample), (e: unknown) => (e as { status?: number }).status === 409);
  const broken = (async () => new Response("oops", { status: 500 })) as unknown as typeof fetch;
  await assert.rejects(createVictimClient("http://v", broken)(sample), (e: unknown) => e instanceof Error && (e as { status?: number }).status === undefined);
});

test("the victim's answer is checked: wrong shapes are refused, the log is capped", async () => {
  for (const body of [{ ok: "yes", log: [] }, { ok: true }, { ok: true, log: [1] }, null, "text"]) {
    const fake = (async () => Response.json(body)) as unknown as typeof fetch;
    await assert.rejects(createVictimClient("http://v", fake)(sample), Error, JSON.stringify(body));
  }
  const long = (async () => Response.json({ ok: true, log: [...Array.from({ length: 149 }, () => "x".repeat(1200)), "last"], extra: 1 })) as unknown as typeof fetch;
  const result = await createVictimClient("http://v", long)(sample);
  assert.deepEqual(Object.keys(result).sort(), ["log", "ok"]);
  assert.equal(result.log.length, 100);
  assert.equal(result.log.at(-1), "last", "the cap keeps the last lines");
  assert.ok(result.log.every((l) => l.length <= 1000));
  const huge = (async () => Response.json({ ok: true, log: ["x".repeat(300_000)] })) as unknown as typeof fetch;
  await assert.rejects(createVictimClient("http://v", huge)(sample), /too large/);
});

// ---- the client's pure parts ----

test("victimLinkUrl builds the link under the current mode's base and refuses anything that leaves it", () => {
  const o = "http://127.0.0.1:8081";
  assert.equal(victimLinkUrl("search?q=<b>hi</b>", o, "xss-link", "naive"), `${o}/v/xss-link/naive/search?q=%3Cb%3Ehi%3C/b%3E`);
  assert.equal(victimLinkUrl("login", o, "xss-bot", "fixed"), `${o}/v/xss-bot/fixed/login`);
  for (const text of ["//evil.example/x", "/login", "../other/login", "../../xss-link/vulnerable/x", "%2e%2e/vulnerable/x", "http://127.0.0.1:8082/v/xss-link/naive/", "javascript:alert(1)", "http://[bad"]) {
    assert.equal(victimLinkUrl(text, o, "xss-link", "naive"), null, text);
  }
});

test("runResultText shows the log's last line, or the error, as one sentence", () => {
  assert.equal(runResultText(200, { ok: true, log: ["started", "the admin opened the support inbox"] }), "Done: the admin opened the support inbox.");
  assert.equal(runResultText(200, { ok: true, log: ["Erik signed in."] }), "Done: Erik signed in.");
  assert.equal(runResultText(200, { ok: true, log: [] }), "Done.");
  assert.equal(runResultText(200, { ok: false, log: ["the page didn't load"] }), "The victim couldn't do that: the page didn't load.");
  assert.equal(runResultText(409, { error: "the victim is busy" }), "The victim couldn't do that: the victim is busy.");
  assert.equal(runResultText(502, { error: "the victim browser isn't reachable" }), "The victim couldn't do that: the victim browser isn't reachable.");
  assert.match(runResultText(403, { error: "forbidden origin" }), /refused it/);
  assert.equal(runResultText(500, null), "The victim couldn't do that: the presenter answered 500.");
  assert.ok(runResultText(200, { ok: true, log: ["x".repeat(5000)] }).length < 400);
});

test("the presenter probes the victim's /healthz as `victim`", () => {
  const probes = presenterProbes(deps.config);
  assert.deepEqual(probes.find((p) => p.name === "victim"), { name: "victim", healthUrl: "http://10.68.0.14:7002/healthz" });
  assert.ok(probes.some((p) => p.name === "attacker"));
  for (const s of deps.config.services) assert.ok(probes.some((p) => p.name === s.name));
  assert.deepEqual(presenterProbes(deps.config, ["shop", "attacker"]).map((p) => p.name), ["shop", "attacker"]);
});

test("a lesson page probes only its target and the attacker box, so a missing victim never slows it", async () => {
  const asked: (readonly string[] | undefined)[] = [];
  const spy = await listen(createPublicApp({ ...deps, health: async (names) => (asked.push(names), { shop: true, attacker: true }) }));
  try {
    assert.equal((await fetch(`${spy.base}/v/xss-bot?step=2`)).status, 200);
    assert.deepEqual(asked, [["shop", "attacker"]]);
    await (await fetch(`${spy.base}/api/status`)).arrayBuffer();
    assert.deepEqual(asked[1], undefined, "/api/status asks for everything, the victim included");
  } finally {
    await spy.close();
  }
});
