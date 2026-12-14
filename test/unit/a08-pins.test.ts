// R13: the A08 artefacts are pinned by version and hash, with no Dependabot ignore rules. This checks each pin that a
// file can show: node-serialize 0.0.4 by integrity in prefs' vendor folder (and in no root lock), Verdaccio's version
// by lockfile, the internal packages' lockfile entries (the stored tarballs themselves are checked on the stack, in
// a08-fixed-matrix.test.ts), Fjordpay 2.4.1's two files against SHA256SUMS with the SRI values recomputed, and which
// folders Dependabot reads. The portal's release signature is made at image build and checked on the stack.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)));
const text = (rel: string) => read(rel).toString("utf8");
interface Lock {
  packages: Record<string, { version?: string; resolved?: string; integrity?: string }>;
}
const lock = (rel: string) => JSON.parse(text(rel)) as Lock;

test("node-serialize 0.0.4 is pinned by version and integrity in targets/prefs/vendor", () => {
  const manifest = JSON.parse(text("targets/prefs/vendor/package.json")) as { dependencies: Record<string, string> };
  assert.deepEqual(manifest.dependencies, { "node-serialize": "0.0.4" });
  const pkg = lock("targets/prefs/vendor/package-lock.json").packages["node_modules/node-serialize"];
  assert.equal(pkg?.version, "0.0.4");
  assert.equal(pkg?.resolved, "https://registry.npmjs.org/node-serialize/-/node-serialize-0.0.4.tgz");
  assert.match(pkg?.integrity ?? "", /^sha512-[A-Za-z0-9+/]{86}==$/);
  assert.match(text("targets/prefs/Dockerfile"), /npm ci/);
});

test("the root package-lock.json (the presenter's dependencies) has no node-serialize", () => {
  for (const path of Object.keys(lock("package-lock.json").packages)) assert.ok(!/node-serialize/.test(path), `node-serialize at ${path}`);
});

test("Dependabot reads Verdaccio's folder and no folder with node-serialize; prefs is listed for docker only (R13)", () => {
  const yml = text(".github/dependabot.yml");
  assert.match(yml, /package-ecosystem: npm\n\s+directory: \/targets\/registry\/vendor/);
  assert.doesNotMatch(yml, /\/targets\/prefs\/vendor/);
  // No ignore rule for any A08 package; the one ignore rule is the LLM lab's pinned model image (P-F15, llm-pins.test.ts).
  assert.deepEqual([...yml.matchAll(/\bignore:\n\s+- dependency-name: "([^"]+)"/g)].map((m) => m[1]), ["ghcr.io/ggml-org/llama.cpp"]);
  assert.equal((yml.match(/\bignore:/g) ?? []).length, 1, "one ignore rule in all");
  const docker = /package-ecosystem: docker\n\s+directories:\n((?:\s+(?:#.*|- \S+)\n)+)/.exec(yml)?.[1] ?? "";
  assert.match(docker, /- \/targets\/prefs$/m);
});

test("Verdaccio is 6.11.4 by manifest and by lockfile integrity, installed with npm ci", () => {
  const manifest = JSON.parse(text("targets/registry/vendor/package.json")) as { dependencies: Record<string, string> };
  assert.deepEqual(manifest.dependencies, { verdaccio: "6.11.4" });
  const pkg = lock("targets/registry/vendor/package-lock.json").packages["node_modules/verdaccio"];
  assert.equal(pkg?.version, "6.11.4");
  assert.match(pkg?.integrity ?? "", /^sha512-/);
  assert.match(text("targets/registry/Dockerfile"), /npm ci --omit=dev --ignore-scripts/);
});

test("the Fixed build's lockfile names Nordvik's own registry and pins both @nordvik packages by sha512", () => {
  const packages = lock("targets/builder/locks/fixed/package-lock.json").packages;
  for (const [name, version] of [["@nordvik/fonts", "2.0.3"], ["@nordvik/pdf-utils", "1.2.0"]] as const) {
    const pkg = packages[`node_modules/${name}`];
    assert.equal(pkg?.version, version, name);
    assert.equal(pkg?.resolved, `http://10.70.0.20:4873/${name}/-/${name.split("/")[1]}-${version}.tgz`, name);
    assert.match(pkg?.integrity ?? "", /^sha512-[A-Za-z0-9+/]{86}==$/, name);
  }
  assert.deepEqual(Object.keys(packages).filter((p) => p.startsWith("node_modules/")).sort(), ["node_modules/@nordvik/fonts", "node_modules/@nordvik/pdf-utils"]);
});

test("Fjordpay 2.4.1: the shop's SHA256SUMS holds the CDN's two files by sha256 and their SRI values, recomputed", () => {
  const sums = text("targets/shop/vendor/SHA256SUMS");
  for (const file of ["checkout.js", "card-form.js"]) {
    const bytes = read(`targets/services/vendors/fjordpay/v2/${file}`);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const sri = `sha384-${createHash("sha384").update(bytes).digest("base64")}`;
    assert.ok(sums.includes(`# sri: ${sri}\n${sha}  fjordpay/2.4.1/${file}\n`), `${file}: sha256 ${sha}, ${sri}`);
  }
});
