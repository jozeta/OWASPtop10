import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import { OPTIONAL_SERVICES, loadConfig } from "../../presenter/src/config.ts";
import { OPTIONAL_PROBE_TIMEOUT_MS, checkServices, presenterProbes } from "../../presenter/src/health.ts";
import { ContentError, parseVariant } from "../../presenter/src/content/parse.ts";
import type { CatalogEntry } from "../../presenter/src/content/load.ts";
import { createResetClient } from "../../presenter/src/reset.ts";
import { startCommand } from "../../presenter/src/views/variant.ts";
import { FIXTURE_CONTENT, ROOT_PACKAGE_JSON, listen, makeDeps } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

// Optional services (R15): containers behind a Compose profile, started only for the lessons that need them.
// A lesson names them with `needs:`; the presenter probes them, shows how to start one that is missing, and
// never lets one into a Reset that names absent containers.

const config = loadConfig({}, ROOT_PACKAGE_JSON);
const FIXTURE = readFileSync(`${FIXTURE_CONTENT}/A03/sql-injection/auth-bypass.md`, "utf8");
const withNeeds = (value: string) => FIXTURE.replace("\nsource:", `\nneeds: ${value}\nsource:`);

test("the config lists the converter as an optional service behind the a06 profile", () => {
  assert.deepEqual(config.optional, [{ name: "converter", label: "image converter", profile: "a06", healthUrl: "http://10.68.0.17:4100/healthz" }]);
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
  // The allowed names come from the config (loadCatalog passes them); an empty list refuses any needs.
  assert.throws(() => parseVariant(withNeeds("converter"), "x.md", {}, undefined, []), /unknown optional service "converter"/);
});

test("startCommand: a core service starts plainly, a profiled one with its profile", () => {
  assert.equal(startCommand("shop"), "docker compose up -d shop");
  assert.equal(startCommand("converter", "a06"), "docker compose --profile a06 up -d converter");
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
