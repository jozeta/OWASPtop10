import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { AI_HEALTH_TIMEOUT_MS, aiHealth } from "../../targets/portal/src/ai/health.ts";
import { createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import { OPTIONAL_SERVICES, loadConfig } from "../../presenter/src/config.ts";
import { OPTIONAL_PROBE_TIMEOUT_MS, checkServices, presenterProbes } from "../../presenter/src/health.ts";
import { ContentError, parseVariant } from "../../presenter/src/content/parse.ts";
import type { CatalogEntry } from "../../presenter/src/content/load.ts";
import { OPTIONAL_HEALTH_TIMEOUT_MS, createResetClient } from "../../presenter/src/reset.ts";
import { startCommand } from "../../presenter/src/views/variant.ts";
import { FIXTURE_CONTENT, ROOT_PACKAGE_JSON, listen, makeDeps } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

// Optional services (R15): containers behind a Compose profile, started only for the lessons that need them.
// A lesson names them with `needs:`; the presenter probes them, shows how to start one that is missing, and
// never lets one into a Reset that names absent containers.

const config = loadConfig({}, ROOT_PACKAGE_JSON);
const FIXTURE = readFileSync(`${FIXTURE_CONTENT}/A03/sql-injection/auth-bypass.md`, "utf8");
const withNeeds = (value: string) => FIXTURE.replace("\nsource:", `\nneeds: ${value}\nsource:`);

/** The A08 services (R11, R14, F3): registry and builder sit on `build` only, so the presenter probes them through the intranet. */
const A08_OPTIONAL = [
  { name: "vendors", label: "vendor stand-in", profile: "a08", healthUrl: "http://10.68.0.18/healthz", resetsWith: ["shop", "intranet"] },
  { name: "registry", label: "internal npm registry", profile: "a08", healthUrl: "http://intranet:8080/build-health.php?service=registry", resetsWith: ["intranet"] },
  { name: "builder", label: "build server", profile: "a08", healthUrl: "http://intranet:8080/build-health.php?service=builder", resetsWith: ["intranet"] },
  { name: "prefs", label: "preferences service", profile: "a08", healthUrl: "http://10.68.0.21:4300/healthz", resetsWith: ["portal"] },
  { name: "agent", label: "desktop agent", profile: "a08", healthUrl: "http://10.68.0.22:4400/healthz", resetsWith: ["portal"] },
];
/** A09's log store (R12): on oplog only, so the presenter probes it through the intranet's logstore-health.php. */
const A09_OPTIONAL = [{ name: "logstore", label: "log store", profile: "a09", healthUrl: "http://intranet:8080/logstore-health.php", resetsWith: ["intranet"] }];
/** The CI/CD lab's forge (P-F18): its health answers on build, so the presenter probes it through the intranet; after the builder. */
const CICD_OPTIONAL = [{ name: "forge", label: "git server", profile: "cicd", healthUrl: "http://intranet:8080/forge-health.php", resetsWith: ["intranet"] }];
/** The LLM lab's model (P-F5): on ai only, so the presenter probes it through the portal's /ai-health; it holds no state. */
const AI_OPTIONAL = [{ name: "llm", label: "language model", profile: "ai", healthUrl: "http://portal:3000/ai-health" }];

test("the config lists the converter behind the a06 profile, the five A08 services behind a08 with the forge behind cicd after the builder, the log store behind a09 and the model behind ai", () => {
  assert.deepEqual(config.optional, [
    { name: "converter", label: "image converter", profile: "a06", healthUrl: "http://10.68.0.17:4100/healthz" },
    ...A08_OPTIONAL.slice(0, 3),
    ...CICD_OPTIONAL,
    ...A08_OPTIONAL.slice(3),
    ...A09_OPTIONAL,
    ...AI_OPTIONAL,
  ]);
  assert.deepEqual(config.optional, OPTIONAL_SERVICES);
  // A copy: changing one config does not change the constant.
  assert.notEqual(config.optional, OPTIONAL_SERVICES);
});

test("needs: converter parses; an unknown name, an empty list or a repeated name is a ContentError", () => {
  assert.deepEqual(parseVariant(withNeeds("converter"), "x.md").meta.needs, ["converter"]);
  assert.equal(parseVariant(FIXTURE, "x.md").meta.needs, undefined, "no needs: no key");
  for (const [value, re] of [
    ["legacy", /needs: unknown optional service "legacy"/],
    ["converter, legacy", /needs: unknown optional service "legacy"/],
    ["converter, converter", /needs: "converter" is named twice/],
    ["converter,", /needs: an empty name/],
  ] as const) {
    assert.throws(() => parseVariant(withNeeds(value), "x.md"), (e: unknown) => e instanceof ContentError && re.test(e.message), value);
  }
  // A08: a list of several (F1), each from the config.
  assert.deepEqual(parseVariant(withNeeds("vendors, registry, builder"), "x.md").meta.needs, ["vendors", "registry", "builder"]);
  assert.throws(() => parseVariant(withNeeds("vendors, npm"), "x.md"), (e: unknown) => e instanceof ContentError && /needs: unknown optional service "npm"/.test(e.message));
  // The allowed names come from the config (loadCatalog passes them); an empty list refuses any needs.
  assert.throws(() => parseVariant(withNeeds("converter"), "x.md", {}, undefined, []), /unknown optional service "converter"/);
});

test("startCommand: a core service starts plainly, a profiled one with its profile", () => {
  assert.equal(startCommand("shop"), "docker compose up -d shop");
  assert.equal(startCommand("converter", "a06"), "docker compose --profile a06 up -d converter");
  // Several missing services: one command names them all (F1).
  assert.equal(startCommand(["registry", "builder"], "a08"), "docker compose --profile a08 up -d registry builder");
  assert.equal(startCommand(["converter"], "a06"), "docker compose --profile a06 up -d converter");
  // Services of two profiles: both profiles, in one command.
  assert.equal(startCommand(["converter", "prefs"], ["a06", "a08"]), "docker compose --profile a06 --profile a08 up -d converter prefs");
  // A09: the log store's hint (Review Focus 4).
  assert.equal(startCommand(["logstore"], "a09"), "docker compose --profile a09 up -d logstore");
  // The LLM lab: the model's hint (Review Focus 1).
  assert.equal(startCommand(["llm"], "ai"), "docker compose --profile ai up -d llm");
  // The CI/CD lab: the forge and the builder its pipelines run on.
  assert.equal(startCommand(["forge", "builder"], ["cicd", "a08"]), "docker compose --profile cicd --profile a08 up -d forge builder");
});

test("/api/status's probes include the optional services", () => {
  const probes = presenterProbes(config);
  assert.ok(probes.some((p) => p.name === "converter" && p.healthUrl === "http://10.68.0.17:4100/healthz"), JSON.stringify(probes));
  // A lesson page asks only for what it names.
  assert.deepEqual(presenterProbes(config, ["shop", "attacker", "converter"]).map((p) => p.name), ["shop", "attacker", "converter"]);
  assert.deepEqual(presenterProbes(config, ["shop", "attacker"]).map((p) => p.name), ["shop", "attacker"]);
});

test("no optional service is in any service's resetWith or in Reset everything's extras", () => {
  const names = new Set(config.optional.map((o) => o.name));
  for (const s of config.services) for (const r of s.resetWith) assert.ok(!names.has(r), `${s.name} resets with ${r}`);
  for (const r of config.resetAllAlso) assert.ok(!names.has(r), `Reset everything restarts ${r}`);
  assert.ok(!config.services.some((s) => names.has(s.name)), "no optional service is a lesson target");
});

test("an optional service's resetsWith names only lesson targets, never itself or another optional service (F2)", () => {
  const targets = new Set(config.services.map((s) => s.name));
  for (const o of config.optional) for (const t of o.resetsWith ?? []) assert.ok(targets.has(t), `${o.name} resets with ${t}, which is no target`);
  assert.equal(config.optional.find((o) => o.name === "converter")?.resetsWith, undefined, "the converter holds no state");
});

test("Reset everything succeeds against a resetter that knows no converter (the a06 profile is off)", async () => {
  const known = new Set(["mysql", "mongo", "shop", "postgres", "mail", "redis", "ops", "metadata", "partner", "fetcher", "portal", "intranet", "victim"]);
  const asked: string[][] = [];
  const fakeFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(config.resetterUrl)) {
      const { services } = JSON.parse(String(init?.body)) as { services: string[] };
      asked.push(services);
      const unknown = services.find((s) => !known.has(s));
      // As resetter/src/reset.ts answers a name with no container (NotResettableError).
      if (unknown) return Response.json({ error: `not resettable: ${unknown}` }, { status: 400 });
      return Response.json({ restarted: services });
    }
    // The a06 profile is off: the converter never answers its health check. Were it in Reset everything's
    // extras, the group's probe would fail and the victim bot would be skipped with a note.
    if (url === config.optional[0]!.healthUrl) return new Response("down", { status: 503 });
    return new Response("ok");
  }) as unknown as typeof fetch;
  const reset = createResetClient(config.resetterUrl, config.services, [], fakeFetch, {
    pollMs: 1,
    healthTimeoutMs: 50,
    alsoOnAll: config.resetAllAlso,
    alsoHealth: presenterProbes(config, config.resetAllAlso),
  });
  const result = await reset({ kind: "all" });
  assert.equal(result.note, undefined, result.note);
  assert.ok(!asked.flat().includes("converter"), JSON.stringify(asked));
  assert.ok(result.restarted.includes("portal"), JSON.stringify(result));
  assert.ok(result.restarted.includes("victim"), `the victim bot is still restarted: ${JSON.stringify(result)}`);
});

test("an optional service that never answers is given up on quickly: /api/status keeps the core probes' bound", async () => {
  const probes = presenterProbes(config);
  for (const p of probes) {
    if (config.optional.some((o) => o.name === p.name)) assert.equal(p.timeoutMs, OPTIONAL_PROBE_TIMEOUT_MS, p.name);
    else assert.equal(p.timeoutMs, undefined, `${p.name} keeps the default bound`);
  }
  assert.equal(OPTIONAL_PROBE_TIMEOUT_MS, 300);
  // The converter's address hangs (no container behind it); every core service answers at once.
  const hang = ((url: string, init?: RequestInit) =>
    url === config.optional[0]!.healthUrl
      ? new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
      : Promise.resolve(new Response("ok"))) as unknown as typeof fetch;
  const start = performance.now();
  const status = await checkServices(probes, hang);
  const ms = performance.now() - start;
  assert.ok(ms < 500, `answered after ${Math.round(ms)} ms`);
  assert.equal(status["converter"], false);
  for (const name of ["shop", "portal", "intranet", "attacker", "victim"]) assert.equal(status[name], true, name);
  // A core service that hangs still gets the full default bound (1500 ms), not the optional one.
  const coreHang = ((url: string, init?: RequestInit) =>
    url === config.services[0]!.healthUrl
      ? new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
      : Promise.resolve(new Response("ok"))) as unknown as typeof fetch;
  const t0 = performance.now();
  await checkServices([config.services[0]!], coreHang, 600);
  assert.ok(performance.now() - t0 >= 550, "a core probe waits its own bound");
});

test("a lesson page's needs: probe waits the core bound (1500 ms), so a busy but running converter is not 'not running'", async () => {
  const names = ["portal", "attacker", "converter"];
  const probes = presenterProbes(config, names);
  for (const p of probes) assert.equal(p.timeoutMs, undefined, `${p.name} keeps checkServices' default bound`);
  // The converter answers after 800 ms (busy converting): too slow for /api/status's 300 ms, in time for the page.
  const slow = ((url: string, init?: RequestInit) =>
    url === config.optional[0]!.healthUrl
      ? new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve(new Response("ok")), 800);
          init?.signal?.addEventListener("abort", () => (clearTimeout(t), reject(new Error("aborted"))));
        })
      : Promise.resolve(new Response("ok"))) as unknown as typeof fetch;
  assert.equal((await checkServices(probes, slow))["converter"], true, "the lesson page sees it running");
  assert.equal((await checkServices(presenterProbes(config), slow))["converter"], false, "/api/status keeps its 300 ms bound");
});

let deps: Deps;
let down: Running;
let up: Running;
const asked: (readonly string[] | undefined)[] = [];

before(async () => {
  deps = await makeDeps();
  // The fixture lesson, as a lesson that needs the converter.
  const catalog: CatalogEntry[] = deps.catalog.map((c) => ({ ...c, variants: c.variants.map((v) => (v.meta.id === "sqli-auth-bypass" ? { ...v, meta: { ...v.meta, needs: ["converter"] } } : v)) }));
  const health = (converter: boolean) => async (names?: readonly string[]) => {
    asked.push(names);
    return { shop: true, portal: true, intranet: true, attacker: true, converter };
  };
  down = await listen(createPublicApp({ ...deps, catalog, health: health(false) }));
  up = await listen(createPublicApp({ ...deps, catalog, health: health(true) }));
});

after(async () => {
  await down.close();
  await up.close();
});

test("a lesson that needs the converter probes it; while it is down the Victim pane says how to start it", async () => {
  asked.length = 0;
  const body = await (await fetch(`${down.base}/v/sqli-auth-bypass?step=2`)).text();
  assert.deepEqual(asked[0], ["shop", "attacker", "converter"]);
  assert.doesNotMatch(body, /<iframe [^>]*data-victim/);
  assert.ok(body.includes("The image converter isn't running."), "names the service by its label");
  assert.match(body, /<figure class="cmd" data-where="host" aria-label="Command to start the image converter"><pre><code>docker compose --profile a06 up -d converter<\/code><\/pre><figcaption><button type="button" data-copy aria-label="Copy command">Copy<\/button>/);
  // The attacker box is up: its terminal is there.
  assert.match(body, /<iframe data-terminal/);
});

test("with the converter running, the lesson's Victim pane is the target as usual", async () => {
  const body = await (await fetch(`${up.base}/v/sqli-auth-bypass?step=2`)).text();
  assert.match(body, /<iframe [^>]*data-victim/);
  assert.doesNotMatch(body, /--profile a06/);
});

// --- A08 (R11, F1, F2): several optional services, one hint, best-effort resets per service ---

/** A fake stack: the resetter answers each call (refusing `refuse`), and each health URL answers `up(url)`. */
function fakeStack(opts: { up: (url: string) => boolean; refuse?: string }) {
  const calls: string[][] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(config.resetterUrl)) {
      const { services } = JSON.parse(String(init?.body)) as { services: string[] };
      calls.push(services);
      if (opts.refuse !== undefined && services.includes(opts.refuse)) return Response.json({ error: `not resettable: ${opts.refuse}` }, { status: 400 });
      return Response.json({ restarted: services });
    }
    return new Response("ok", { status: opts.up(url) ? 200 : 503 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const urlOf = (name: string) => config.optional.find((o) => o.name === name)!.healthUrl;
const clientFor = (f: ReturnType<typeof fakeStack>) =>
  createResetClient(config.resetterUrl, config.services, [], f.impl, {
    pollMs: 1,
    healthTimeoutMs: 50,
    alsoOnAll: config.resetAllAlso,
    alsoHealth: presenterProbes(config, config.resetAllAlso),
    optional: config.optional,
  });
const TARGETS = ["mysql", "mongo", "shop", "postgres", "mail", "redis", "ops", "metadata", "partner", "fetcher", "portal", "intranet"];

test("a target's Reset restarts its running resetsWith services, each in its own call, and notes a stopped one", async () => {
  // The vendor stand-in and the registry run; the builder doesn't (nor the portal's two).
  const stopped = new Set([urlOf("builder"), urlOf("prefs"), urlOf("agent")]);
  const f = fakeStack({ up: (url) => !stopped.has(url) });
  const result = await clientFor(f)({ kind: "service", name: "intranet" });
  assert.deepEqual(f.calls, [["intranet"], ["vendors"], ["registry"], ["forge"], ["logstore"]]);
  assert.deepEqual(result.restarted, ["intranet", "vendors", "registry", "forge", "logstore"]);
  assert.match(result.note ?? "", /build server wasn't running, so it was not restarted/);
  assert.doesNotMatch(result.note ?? "", /vendor|registry|preferences|agent|log store|git server/, "only the intranet's stopped one is named");
});

test("a portal Reset restarts the preferences service and the agent, never the vendor stand-in (the SMS bill is the portal's own receipts, CR-1)", async () => {
  const f = fakeStack({ up: () => true });
  const result = await clientFor(f)({ kind: "service", name: "portal" });
  assert.deepEqual(f.calls.slice(1), [["prefs"], ["agent"]]);
  assert.deepEqual(result.restarted.slice(-2), ["prefs", "agent"]);
  assert.ok(!f.calls.flat().includes("vendors"), JSON.stringify(f.calls));
  assert.deepEqual(config.optional.find((o) => o.name === "vendors")?.resetsWith, ["shop", "intranet"]);
});

test("a target's Reset with every optional service stopped succeeds and asks the resetter for the target only", async () => {
  const optional = new Set(config.optional.map((o) => o.healthUrl));
  const f = fakeStack({ up: (url) => !optional.has(url) });
  const shop = await clientFor(f)({ kind: "service", name: "shop" });
  assert.deepEqual(f.calls, [["mysql", "mongo", "shop"]]);
  assert.deepEqual(shop.restarted, ["mysql", "mongo", "shop"]);
  assert.match(shop.note ?? "", /vendor stand-in wasn't running/);
});

test("Reset everything restarts every running resetsWith service and the victim; one absent or refused service never skips the rest", async () => {
  // The preferences service is stopped; the resetter refuses the registry (its container is gone); the rest run.
  const f = fakeStack({ up: (url) => url !== urlOf("prefs"), refuse: "registry" });
  const result = await clientFor(f)({ kind: "all" });
  assert.deepEqual(f.calls, [TARGETS, ["vendors"], ["registry"], ["builder"], ["forge"], ["agent"], ["logstore"], ["victim"]]);
  assert.deepEqual(result.restarted, [...TARGETS, "vendors", "builder", "forge", "agent", "logstore", "victim"]);
  assert.match(result.note ?? "", /internal npm registry couldn't be restarted: not resettable: registry/);
  assert.match(result.note ?? "", /preferences service wasn't running/);
  assert.ok(!f.calls.flat().includes("converter"), "the converter has no resetsWith: never restarted");
});

// A09 (R12, Review Focus 4): the log store resets with the intranet only, and a stopped one never fails the Reset.
test("an intranet Reset restarts a running log store in its own call, and notes a stopped one", async () => {
  const running = fakeStack({ up: () => true });
  const up = await clientFor(running)({ kind: "service", name: "intranet" });
  assert.deepEqual(running.calls.at(-1), ["logstore"]);
  assert.ok(up.restarted.includes("logstore"), JSON.stringify(up));
  const stopped = fakeStack({ up: (url) => url !== urlOf("logstore") });
  const down = await clientFor(stopped)({ kind: "service", name: "intranet" });
  assert.ok(!stopped.calls.flat().includes("logstore"), JSON.stringify(stopped.calls));
  assert.deepEqual(down.restarted, ["intranet", "vendors", "registry", "builder", "forge"]);
  assert.match(down.note ?? "", /log store wasn't running, so it was not restarted/);
  // Nothing but the intranet takes it along.
  for (const name of ["shop", "portal"]) {
    const f = fakeStack({ up: () => true });
    await clientFor(f)({ kind: "service", name });
    assert.ok(!f.calls.flat().includes("logstore"), `${name}: ${JSON.stringify(f.calls)}`);
  }
  assert.deepEqual(config.optional.find((o) => o.name === "logstore")?.resetsWith, ["intranet"]);
});

test("logstore-health.php gives up on its own probe before /api/status does, and probes only the log store's literal address", () => {
  const php = readFileSync(new URL("../../targets/intranet/www/logstore-health.php", import.meta.url), "utf8");
  const timeout = Number(/'timeout' => ([\d.]+)/.exec(php)?.[1]);
  assert.ok(timeout > 0 && timeout * 1000 < OPTIONAL_PROBE_TIMEOUT_MS, `timeout ${timeout} s`);
  assert.deepEqual([...php.matchAll(/'(http:[^']+)'/g)].map((m) => m[1]), ["http://10.72.0.10:4500/healthz"]);
});

test("forge-health.php gives up on its own probe before /api/status does, and probes only the forge's build address", () => {
  const php = readFileSync(new URL("../../targets/intranet/www/forge-health.php", import.meta.url), "utf8");
  const timeout = Number(/'timeout' => ([\d.]+)/.exec(php)?.[1]);
  assert.ok(timeout > 0 && timeout * 1000 < OPTIONAL_PROBE_TIMEOUT_MS, `timeout ${timeout} s`);
  assert.deepEqual([...php.matchAll(/'(http:[^']+)'/g)].map((m) => m[1]), ["http://10.70.0.23:3000/healthz"]);
  assert.deepEqual(config.optional.find((o) => o.name === "forge")?.resetsWith, ["intranet"]);
  const names = config.optional.map((o) => o.name);
  assert.equal(names.indexOf("forge"), names.indexOf("builder") + 1, "the forge restarts right after the builder (P-F18)");
});

test("build-health.php gives up on its own probe before /api/status gives up on it, so no intranet worker waits on an abandoned probe", () => {
  const php = readFileSync(new URL("../../targets/intranet/www/build-health.php", import.meta.url), "utf8");
  const timeout = Number(/'timeout' => ([\d.]+)/.exec(php)?.[1]);
  assert.ok(timeout > 0 && timeout * 1000 < OPTIONAL_PROBE_TIMEOUT_MS, `timeout ${timeout} s`);
});

test("an optional service gets a shorter health wait after its restart (30 s by default) than the core services", async () => {
  assert.equal(OPTIONAL_HEALTH_TIMEOUT_MS, 30_000);
  // The vendor stand-in answers before its restart and never after it; the core services always answer.
  let restarted = false;
  const f = fakeStack({ up: (url) => url !== urlOf("vendors") || !restarted });
  const impl = (async (input: string | URL, init?: RequestInit) => {
    if (String(input).startsWith(config.resetterUrl) && String(init?.body).includes('"vendors"')) restarted = true;
    return f.impl(input, init);
  }) as unknown as typeof fetch;
  const reset = createResetClient(config.resetterUrl, config.services, [], impl, { pollMs: 1, healthTimeoutMs: 5_000, optionalHealthTimeoutMs: 50, optional: config.optional });
  const t0 = performance.now();
  const result = await reset({ kind: "service", name: "shop" });
  assert.ok(performance.now() - t0 < 2_000, "gave up on the optional bound, not the core one");
  assert.deepEqual(result.restarted, ["mysql", "mongo", "shop", "vendors"]);
  assert.match(result.note ?? "", /vendor stand-in not healthy 0\.05 s after the reset/);
});

test("a lesson that needs several services names every one that is down in one hint and one command", async () => {
  const base = await makeDeps();
  const catalog: CatalogEntry[] = base.catalog.map((c) => ({ ...c, variants: c.variants.map((v) => (v.meta.id === "sqli-auth-bypass" ? { ...v, meta: { ...v.meta, needs: ["vendors", "registry", "builder"] } } : v)) }));
  const seen: (readonly string[] | undefined)[] = [];
  const health = async (names?: readonly string[]) => {
    seen.push(names);
    return { shop: true, attacker: true, vendors: true, registry: false, builder: false };
  };
  const app = await listen(createPublicApp({ ...base, catalog, health }));
  try {
    const body = await (await fetch(`${app.base}/v/sqli-auth-bypass?step=2`)).text();
    assert.deepEqual(seen[0], ["shop", "attacker", "vendors", "registry", "builder"]);
    assert.doesNotMatch(body, /<iframe [^>]*data-victim/);
    assert.ok(body.includes("The internal npm registry and the build server aren't running."), "names both by their labels");
    assert.match(body, /aria-label="Command to start the internal npm registry and the build server"><pre><code>docker compose --profile a08 up -d registry builder<\/code><\/pre>/);
    assert.doesNotMatch(body, /up -d [^<]*vendors/, "a running service is not in the command");
  } finally {
    await app.close();
  }
});

// The LLM lab (P-F5, P-F17): the presenter is not on ai, so it probes the model through the portal's /ai-health, which
// asks LLM_URL/health (the compose setting, never a request's choice) within 1 s and answers 200 or 503 (CR-6: a model
// busy generating on a slow host still answers /health within it). A lesson page's needs: probe (1.5 s) gets the
// portal's answer; for /api/status (OPTIONAL_PROBE_TIMEOUT_MS) a slow answer and a 503 both read as "not running".
test("/ai-health answers 200 only when the model's /health does, within its own bound, before a lesson page's probe gives up", async () => {
  assert.equal(AI_HEALTH_TIMEOUT_MS, 1000);
  assert.ok(AI_HEALTH_TIMEOUT_MS < 1500, `timeout ${AI_HEALTH_TIMEOUT_MS} ms, under checkServices' core bound`);
  const asked: string[] = [];
  let status = 200;
  let delay = 0;
  const model = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    setTimeout(() => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(status === 200 ? '{"status":"ok"}' : '{"error":{"code":503,"message":"Loading model"}}');
    }, delay);
  });
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
  const llmUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}`;
  const probe = async (url: string) => {
    const app = await listen(express().get("/ai-health", aiHealth(url)));
    try {
      const r = await fetch(`${app.base}/ai-health?url=http://10.68.0.20:8000/`);
      return { status: r.status, body: await r.text(), cache: r.headers.get("cache-control") };
    } finally {
      await app.close();
    }
  };
  try {
    assert.deepEqual(await probe(llmUrl), { status: 200, body: "ok", cache: "no-store" });
    assert.deepEqual(asked, ["GET /health"], "the model's own /health, whatever the request carries");
    status = 503;
    assert.deepEqual(await probe(llmUrl), { status: 503, body: "down", cache: "no-store" }, "loading");
    status = 200;
    delay = 600;
    assert.equal((await probe(llmUrl)).status, 200, "busy but answering within 1 s is up");
    delay = 1400;
    const t0 = performance.now();
    assert.equal((await probe(llmUrl)).status, 503, "slow");
    assert.ok(performance.now() - t0 < 1300, "gave up at its own bound");
    for (const bad of ["", "http://example.com:80", "file:///etc/passwd"]) assert.equal((await probe(bad)).status, 503, `LLM_URL ${bad}`);
  } finally {
    model.closeAllConnections();
    await new Promise<void>((resolve) => model.close(() => resolve()));
  }
});
