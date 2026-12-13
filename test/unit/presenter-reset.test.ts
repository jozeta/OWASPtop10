import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_RESET_BUDGET_MS, RESET_BUDGET_PER_SERVICE_MS, createResetClient, resetBudgetMs } from "../../presenter/src/reset.ts";
import { createPublicApp } from "../../presenter/src/app.ts";
import { loadConfig } from "../../presenter/src/config.ts";
import { presenterProbes } from "../../presenter/src/health.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { FIXTURE_CONTENT, FIXTURE_LABS, ROOT_PACKAGE_JSON, VARS, listen, makeDeps } from "../helpers/presenter.ts";

const services = loadConfig({}, ROOT_PACKAGE_JSON).services;
const catalog = await loadCatalog(FIXTURE_CONTENT, VARS, FIXTURE_LABS);
const RESETTER = "http://10.66.0.20:7000";
const FAST = { pollMs: 1, healthTimeoutMs: 50 };

interface Call { url: string; init?: RequestInit }

/** A fake fetch: the resetter answers `resetter(body)`, health URLs answer `healthy(url)`. */
function fakeFetch(opts: { resetter?: (body: unknown) => Promise<Response> | Response; healthy?: (url: string) => boolean } = {}) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith(RESETTER)) {
      const body = JSON.parse(String(init?.body)) as { services: string[] };
      return opts.resetter ? opts.resetter(body) : Response.json({ restarted: body.services });
    }
    return new Response("ok", { status: (opts.healthy?.(url) ?? true) ? 200 : 503 });
  }) as unknown as typeof fetch;
  return { impl, calls, resetCalls: () => calls.filter((c) => c.url.startsWith(RESETTER)) };
}

test("variant sqli-auth-bypass resets its target's database, then the target", async () => {
  const f = fakeFetch();
  const reset = createResetClient(RESETTER, services, catalog, f.impl, FAST);
  assert.deepEqual(await reset({ kind: "variant", id: "sqli-auth-bypass" }), { restarted: ["mysql", "mongo", "shop"] });
  const [call] = f.resetCalls();
  assert.equal(call!.url, `${RESETTER}/reset`);
  assert.equal(call!.init?.method, "POST");
  assert.equal(new Headers(call!.init?.headers).get("content-type"), "application/json");
  assert.deepEqual(JSON.parse(String(call!.init?.body)), { services: ["mysql", "mongo", "shop"] });
  assert.ok(f.calls.some((c) => c.url === "http://shop:3000/healthz"), "waits for the shop's health");
});

test("service and all scopes send their services in database-first order", async () => {
  const f = fakeFetch();
  const reset = createResetClient(RESETTER, services, catalog, f.impl, FAST);
  await reset({ kind: "service", name: "intranet" });
  await reset({ kind: "service", name: "portal" });
  await reset({ kind: "all" });
  assert.deepEqual(
    f.resetCalls().map((c) => JSON.parse(String(c.init?.body))),
    [{ services: ["intranet"] }, { services: ["postgres", "mail", "redis", "ops", "metadata", "partner", "fetcher", "portal"] }, { services: ["mysql", "mongo", "shop", "postgres", "mail", "redis", "ops", "metadata", "partner", "fetcher", "portal", "intranet"] }],
  );
});

const TARGETS = ["mysql", "mongo", "shop", "postgres", "mail", "redis", "ops", "metadata", "partner", "fetcher", "portal", "intranet"];
const bodies = (f: ReturnType<typeof fakeFetch>) => f.resetCalls().map((c) => JSON.parse(String(c.init?.body)) as unknown);

test("Reset everything restarts the targets first, then the victim bot in its own call; no lesson reset does", async () => {
  const config = loadConfig({}, ROOT_PACKAGE_JSON);
  assert.deepEqual(config.resetAllAlso, ["victim"]);
  assert.ok(!config.services.some((s) => s.name === "victim" || s.resetWith.includes("victim")), "the victim is no lesson's reset target");
  const alsoHealth = presenterProbes(config, ["victim"]);
  const f = fakeFetch();
  const reset = createResetClient(RESETTER, config.services, catalog, f.impl, { ...FAST, alsoOnAll: config.resetAllAlso, alsoHealth });
  await reset({ kind: "variant", id: "sqli-auth-bypass" });
  assert.deepEqual(await reset({ kind: "all" }), { restarted: [...TARGETS, "victim"] });
  assert.deepEqual(bodies(f), [{ services: ["mysql", "mongo", "shop"] }, { services: TARGETS }, { services: ["victim"] }]);
  assert.ok(f.calls.some((c) => c.url === alsoHealth[0]!.healthUrl), "polls the victim's health");
});

test("CR3: a victim that isn't running is skipped: the targets reset, and a note says so", async () => {
  const config = loadConfig({}, ROOT_PACKAGE_JSON);
  const alsoHealth = presenterProbes(config, ["victim"]);
  const f = fakeFetch({ healthy: (url) => url !== alsoHealth[0]!.healthUrl });
  const reset = createResetClient(RESETTER, config.services, catalog, f.impl, { ...FAST, alsoOnAll: config.resetAllAlso, alsoHealth });
  const result = await reset({ kind: "all" });
  assert.deepEqual(result.restarted, TARGETS);
  assert.match(result.note ?? "", /victim bot wasn't running/);
  assert.deepEqual(bodies(f), [{ services: TARGETS }], "the victim is never asked for");
  // A lesson reset never looks at the victim.
  const f2 = fakeFetch({ healthy: (url) => url !== alsoHealth[0]!.healthUrl });
  const lesson = createResetClient(RESETTER, config.services, catalog, f2.impl, { ...FAST, alsoOnAll: config.resetAllAlso, alsoHealth });
  assert.deepEqual(await lesson({ kind: "variant", id: "sqli-auth-bypass" }), { restarted: ["mysql", "mongo", "shop"] });
  assert.ok(!f2.calls.some((c) => c.url === alsoHealth[0]!.healthUrl));
});

test("CR3: a victim restart that is refused or never comes back is a note; the targets' reset still succeeds", async () => {
  const config = loadConfig({}, ROOT_PACKAGE_JSON);
  const alsoHealth = presenterProbes(config, ["victim"]);
  const opts = { ...FAST, alsoOnAll: config.resetAllAlso, alsoHealth };
  const refused = fakeFetch({ resetter: (b) => ((b as { services: string[] }).services.includes("victim") ? Response.json({ error: "not resettable: victim" }, { status: 404 }) : Response.json({ restarted: (b as { services: string[] }).services })) });
  const r1 = await createResetClient(RESETTER, config.services, catalog, refused.impl, opts)({ kind: "all" });
  assert.deepEqual(r1.restarted, TARGETS);
  assert.match(r1.note ?? "", /victim bot couldn't be restarted: not resettable: victim/);
  // Healthy before its restart, never after it.
  let victimRestarted = false;
  const stuck = fakeFetch({
    resetter: (b) => {
      if ((b as { services: string[] }).services.includes("victim")) victimRestarted = true;
      return Response.json({ restarted: (b as { services: string[] }).services });
    },
    healthy: (url) => url !== alsoHealth[0]!.healthUrl || !victimRestarted,
  });
  const r2 = await createResetClient(RESETTER, config.services, catalog, stuck.impl, opts)({ kind: "all" });
  assert.deepEqual(r2.restarted, [...TARGETS, "victim"]);
  assert.match(r2.note ?? "", /victim bot not healthy/);
});

test("CR3: when the targets' reset fails, Reset everything fails and the victim is left alone", async () => {
  const config = loadConfig({}, ROOT_PACKAGE_JSON);
  const alsoHealth = presenterProbes(config, ["victim"]);
  const f = fakeFetch({ resetter: () => Response.json({ error: "boom" }, { status: 502 }) });
  const reset = createResetClient(RESETTER, config.services, catalog, f.impl, { ...FAST, alsoOnAll: config.resetAllAlso, alsoHealth });
  await assert.rejects(reset({ kind: "all" }), (err: unknown) => (err as { status?: number }).status === 502 && /boom/.test((err as Error).message));
  assert.deepEqual(bodies(f), [{ services: TARGETS }]);
});

test("two overlapping calls: the second rejects with status 409", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const f = fakeFetch({ resetter: async (body) => (await gate, Response.json({ restarted: (body as { services: string[] }).services })) });
  const reset = createResetClient(RESETTER, services, catalog, f.impl, FAST);
  const first = reset({ kind: "variant", id: "sqli-auth-bypass" });
  await assert.rejects(reset({ kind: "service", name: "portal" }), (err: unknown) => (err as { status?: number }).status === 409);
  release();
  await first;
  assert.equal(f.resetCalls().length, 1);
  // Once the first is done, the next reset runs.
  await reset({ kind: "service", name: "portal" });
});

test("an unknown service or variant rejects with 400 before any fetch", async () => {
  const f = fakeFetch();
  const reset = createResetClient(RESETTER, services, catalog, f.impl, FAST);
  for (const scope of [{ kind: "service", name: "gateway" }, { kind: "variant", id: "no-such-variant" }] as const) {
    await assert.rejects(reset(scope), (err: unknown) => (err as { status?: number }).status === 400);
  }
  assert.equal(f.calls.length, 0);
});

test("resetter refusals and outages reject with 409 for busy and 502 otherwise", async () => {
  const cases: [() => Response, number][] = [
    [() => Response.json({ error: "already resetting" }, { status: 409 }), 409],
    [() => Response.json({ error: "not resettable: shop" }, { status: 404 }), 502],
    [() => Response.json({ error: "engine down" }, { status: 502 }), 502],
    [() => Response.json({ nope: 1 }), 502],
    [
      () => {
        throw new TypeError("fetch failed");
      },
      502,
    ],
  ];
  for (const [answer, status] of cases) {
    const reset = createResetClient(RESETTER, services, catalog, fakeFetch({ resetter: answer }).impl, FAST);
    await assert.rejects(reset({ kind: "service", name: "intranet" }), (err: unknown) => (err as { status?: number }).status === status);
  }
});

test("a target that stays unhealthy after the restart rejects, and the client is free again", async () => {
  let healthy = false;
  const f = fakeFetch({ healthy: () => healthy });
  const reset = createResetClient(RESETTER, services, catalog, f.impl, FAST);
  await assert.rejects(reset({ kind: "variant", id: "sqli-auth-bypass" }), /not healthy/);
  healthy = true;
  assert.deepEqual(await reset({ kind: "variant", id: "sqli-auth-bypass" }), { restarted: ["mysql", "mongo", "shop"] });
});

test("POST /api/reset passes 409 and 400 through and maps other failures to 502", async () => {
  const errors: [unknown, number][] = [
    [Object.assign(new Error("Already resetting"), { status: 409 }), 409],
    [Object.assign(new Error("unknown service"), { status: 400 }), 400],
    [Object.assign(new Error("odd"), { status: 418 }), 502],
    [new Error("resetter unreachable"), 502],
  ];
  for (const [err, status] of errors) {
    const deps = await makeDeps({ reset: () => Promise.reject(err) });
    const app = await listen(createPublicApp(deps));
    try {
      const r = await fetch(`${app.base}/api/reset`, {
        method: "POST",
        headers: { origin: deps.config.presenterOrigin, "content-type": "application/json" },
        body: JSON.stringify({ scope: { kind: "all" } }),
      });
      assert.equal(r.status, status, String(err));
    } finally {
      await app.close();
    }
  }
});

// CR5: Node's fetch (undici) gives up on a response whose headers take longer than 300 s
// (headersTimeout), and reports it as a TypeError with cause.code UND_ERR_HEADERS_TIMEOUT. The
// presenter's own budget stays below that, and undici's timeout still means "may still finish".
test("the reset budget stays below undici's 300 s headers timeout", () => {
  assert.equal(resetBudgetMs(1), RESET_BUDGET_PER_SERVICE_MS);
  assert.equal(resetBudgetMs(2), 2 * RESET_BUDGET_PER_SERVICE_MS);
  for (const n of [3, 5, 20]) assert.ok(resetBudgetMs(n) < 300_000, `${n} services: ${resetBudgetMs(n)} ms`);
  assert.equal(resetBudgetMs(5), MAX_RESET_BUDGET_MS);
});

test("an undici headers or body timeout from the resetter is a 504, not 'unreachable'", async () => {
  for (const code of ["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]) {
    const answer = () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("timeout"), { code }) });
    };
    const reset = createResetClient(RESETTER, services, catalog, fakeFetch({ resetter: answer }).impl, FAST);
    await assert.rejects(reset({ kind: "all" }), (err: unknown) => (err as { status?: number }).status === 504, code);
  }
});
