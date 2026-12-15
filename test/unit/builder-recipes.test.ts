// A08 dependency-confusion: the three recipes (R6) and the build server's API. Vulnerable depends on the unscoped
// `nordvik-pdf-utils@^1.2.0` with `npm install`; Naive pins it exactly (its own `nordvik-fonts@^2.0.0` still floats);
// Fixed depends on `@nordvik/pdf-utils@1.2.0`, maps the scope to the internal registry and runs `npm ci` with a
// lockfile whose every package has its integrity. The API takes builds from its clients only, one at a time, and
// answers the log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { RECIPES, filesOf, stepsOf } from "../../targets/builder/src/variants/dependency-confusion/index.ts";
import { createApi } from "../../targets/builder/src/api.ts";
import { Busy, Unswept } from "../../targets/builder/src/build.ts";
import type { Builder, BuildResult } from "../../targets/builder/src/build.ts";

const REGISTRY = "http://10.70.0.20:4873/";

test("Vulnerable: the unscoped internal name with an open range, from the internal registry, with npm install", () => {
  const r = RECIPES.vulnerable;
  assert.deepEqual(r.packageJson, { name: "invoice-export", version: "1.0.0", private: true, dependencies: { "nordvik-pdf-utils": "^1.2.0" } });
  assert.equal(r.npmrc, `registry=${REGISTRY}\n`);
  assert.deepEqual(r.command, ["npm", "install"]);
  assert.equal(r.lockfile, undefined);
});

test("Naive: the direct dependency pinned exactly; nothing else changed", () => {
  const r = RECIPES.naive;
  assert.deepEqual(r.packageJson, { name: "invoice-export", version: "1.0.0", private: true, dependencies: { "nordvik-pdf-utils": "1.2.0" } });
  assert.equal(r.npmrc, `registry=${REGISTRY}\n`);
  assert.deepEqual(r.command, ["npm", "install"]);
  assert.equal(r.lockfile, undefined);
});

test("Fixed: the @nordvik scope from the internal registry, npm ci, and a lockfile that pins every package by integrity", () => {
  const r = RECIPES.fixed;
  assert.deepEqual(r.packageJson, { name: "invoice-export", version: "1.0.0", private: true, dependencies: { "@nordvik/pdf-utils": "1.2.0" } });
  assert.equal(r.npmrc, `registry=${REGISTRY}\n@nordvik:registry=${REGISTRY}\n`);
  assert.deepEqual(r.command, ["npm", "ci"]);
  const lock = JSON.parse(r.lockfile ?? "null") as { name: string; lockfileVersion: number; packages: Record<string, { version?: string; resolved?: string; integrity?: string; dependencies?: Record<string, string> }> };
  assert.equal(lock.name, "invoice-export");
  assert.equal(lock.lockfileVersion, 3);
  assert.deepEqual(lock.packages[""]?.dependencies, r.packageJson["dependencies"], "npm ci refuses a lockfile that does not match package.json");
  assert.deepEqual(Object.keys(lock.packages).sort(), ["", "node_modules/@nordvik/fonts", "node_modules/@nordvik/pdf-utils"]);
  for (const [path, name, version] of [["node_modules/@nordvik/pdf-utils", "@nordvik/pdf-utils", "1.2.0"], ["node_modules/@nordvik/fonts", "@nordvik/fonts", "2.0.3"]] as const) {
    const p = lock.packages[path]!;
    assert.equal(p.version, version, path);
    assert.equal(p.resolved, `${REGISTRY}${name}/-/${name.split("/")[1]}-${version}.tgz`, path);
    assert.match(p.integrity ?? "", /^sha512-[A-Za-z0-9+/]{86}==$/, path);
  }
});

test("the build's files and steps: package.json, .npmrc and the lockfile; the mode's command with its scripts' output in the log, then the installed tree", () => {
  assert.deepEqual(Object.keys(filesOf(RECIPES.vulnerable)).sort(), [".npmrc", "package.json"]);
  assert.deepEqual(Object.keys(filesOf(RECIPES.fixed)).sort(), [".npmrc", "package-lock.json", "package.json"]);
  assert.equal(filesOf(RECIPES.naive)["package.json"], `${JSON.stringify(RECIPES.naive.packageJson, null, 2)}\n`);
  assert.deepEqual(stepsOf(RECIPES.vulnerable), [["npm", "install", "--foreground-scripts"], ["npm", "ls", "--all"]]);
  assert.deepEqual(stepsOf(RECIPES.fixed), [["npm", "ci", "--foreground-scripts"], ["npm", "ls", "--all"]]);
});

/** A builder that records its builds and answers `result` (or throws Busy while `busy`). */
function fakeBuilder(result: BuildResult, busy = false): Builder & { calls: { label: string; files: Record<string, string>; steps: readonly (readonly string[])[] }[] } {
  const calls: { label: string; files: Record<string, string>; steps: readonly (readonly string[])[] }[] = [];
  return {
    calls,
    running: () => busy,
    async build(label, files, steps) {
      if (busy) throw new Busy();
      calls.push({ label, files: { ...files }, steps });
      return result;
    },
    execute: async () => Promise.reject(new Error("not a pipeline test")),
  };
}

async function withApi(builder: Builder, clients: string[], fn: (base: string) => Promise<void>): Promise<void> {
  const server = createServer(createApi({ builder, clients: new Set(clients), now: () => new Date("2026-12-06T14:03:11Z") }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const post = (base: string, path: string, body: string, type = "application/json") => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": type }, body });

test("POST /build/<mode> from a client: the mode's recipe is built, and the answer is the log under one line naming the build", async () => {
  const builder = fakeBuilder({ log: "$ npm install --foreground-scripts\nadded 2 packages in 1s\nBuild succeeded in 1.0 s.\n", exit: 0, timedOut: false });
  await withApi(builder, ["127.0.0.1"], async (base) => {
    const r = await post(base, "/build/naive", '{"branch":"main"}');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(r.headers.get("x-build-exit"), "0");
    assert.equal(await r.text(), "Build of invoice-export, branch main, started 2026-12-06 14:03:11 UTC\n$ npm install --foreground-scripts\nadded 2 packages in 1s\nBuild succeeded in 1.0 s.\n");
    assert.deepEqual(builder.calls.map((c) => c.label), ["naive"]);
    assert.deepEqual(builder.calls[0]!.files, filesOf(RECIPES.naive));
    assert.deepEqual(builder.calls[0]!.steps, stepsOf(RECIPES.naive));
  });
});

test("a build refused because the sweep left a process answers 503 with the builder's reason", async () => {
  const builder: Builder = { running: () => false, build: async () => { throw new Unswept(); }, execute: async () => { throw new Unswept(); } };
  await withApi(builder, ["127.0.0.1"], async (base) => {
    const r = await post(base, "/build/fixed", '{"branch":"main"}');
    assert.equal(r.status, 503);
    assert.equal(await r.text(), "The build server could not end a process an earlier build started. Reset the intranet to restart it.\n");
  });
});

test("a stopped build answers 200 with X-Build-Exit: stopped; a failed one with its status", async () => {
  await withApi(fakeBuilder({ log: "Build stopped after 60.0 s: …\n", exit: null, timedOut: true }), ["127.0.0.1"], async (base) => {
    assert.equal((await post(base, "/build/vulnerable", '{"branch":"main"}')).headers.get("x-build-exit"), "stopped");
  });
  await withApi(fakeBuilder({ log: "Build failed …\n", exit: 1, timedOut: false }), ["127.0.0.1"], async (base) => {
    assert.equal((await post(base, "/build/vulnerable", '{"branch":"main"}')).headers.get("x-build-exit"), "1");
  });
});

test("refusals: another source 403, a build while one runs 409, an unknown branch 422, a bad body 400 or 415, an unknown mode 404, a GET 405", async () => {
  const builder = fakeBuilder({ log: "", exit: 0, timedOut: false });
  await withApi(builder, ["10.70.0.13"], async (base) => {
    const r = await post(base, "/build/vulnerable", '{"branch":"main"}');
    assert.equal(r.status, 403);
    assert.equal(await r.text(), "Forbidden\n");
  });
  await withApi(fakeBuilder({ log: "", exit: 0, timedOut: false }, true), ["127.0.0.1"], async (base) => {
    const r = await post(base, "/build/vulnerable", '{"branch":"main"}');
    assert.equal(r.status, 409);
    assert.equal(await r.text(), "A build is already running.\n");
  });
  await withApi(builder, ["127.0.0.1"], async (base) => {
    const branch = await post(base, "/build/vulnerable", '{"branch":"release"}');
    assert.equal(branch.status, 422);
    assert.equal(await branch.text(), 'invoice-export has no branch "release". Its only branch is main.\n');
    for (const body of ['{"branch":""}', '{"branch":"a b"}', '{"branch":1}', "{}", "not json", `{"branch":"${"a".repeat(65)}"}`, `{"branch":"main","x":"${"a".repeat(1100)}"}`]) {
      assert.equal((await post(base, "/build/vulnerable", body)).status, 400, body.slice(0, 40));
    }
    assert.equal((await post(base, "/build/vulnerable", '{"branch":"main"}', "text/plain")).status, 415);
    assert.equal((await post(base, "/build/other", '{"branch":"main"}')).status, 404);
    assert.equal((await fetch(`${base}/build/vulnerable`)).status, 405);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal(builder.calls.length, 0, "nothing was built");
  });
});

test("/healthz answers anyone", async () => {
  await withApi(fakeBuilder({ log: "", exit: 0, timedOut: false }), ["10.70.0.13"], async (base) => {
    const r = await fetch(`${base}/healthz`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "ok\n");
  });
});
