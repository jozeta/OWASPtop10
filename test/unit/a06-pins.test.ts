// R16: the A06 lessons' component versions are pinned in files, and this checks each pin: the jQuery builds the shop
// serves, the lodash each portal child installs, Bash 4.3.0 and its 26 patches, the two ImageMagick sources, and that
// the root lockfile (the presenter's own dependencies) holds no lodash below 4.17.21 and no jquery.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");
/** The `<sha256>  <file>` lines of a SHA256SUMS file. */
const sums = (rel: string) => [...read(rel).matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)].map((m) => ({ sha: m[1]!, file: m[2]! }));
const LODASH = "targets/portal/src/variants/lodash-pollution";

test("the shop's SHA256SUMS holds exactly jQuery 1.8.3, 3.4.1 and 3.7.1, and (A08) Fjordpay 2.4.1's two files", () => {
  assert.deepEqual(sums("targets/shop/vendor/SHA256SUMS").map((s) => s.file), ["jquery-1.8.3.min.js", "jquery-3.4.1.min.js", "jquery-3.7.1.min.js", "fjordpay/2.4.1/checkout.js", "fjordpay/2.4.1/card-form.js"]);
});

test("each lodash mode's manifest and lock pin one exact version: 4.17.4, 4.17.10, 4.17.21", () => {
  const want = { vulnerable: "4.17.4", naive: "4.17.10", fixed: "4.17.21" } as const;
  for (const [mode, version] of Object.entries(want)) {
    const manifest = JSON.parse(read(`${LODASH}/${mode}.package.json`)) as { dependencies: Record<string, string> };
    assert.equal(manifest.dependencies["lodash"], version, `${mode} manifest`);
    const lock = JSON.parse(read(`${LODASH}/locks/${mode}/package-lock.json`)) as { packages: Record<string, { version?: string; resolved?: string; integrity?: string }> };
    const pkg = lock.packages["node_modules/lodash"];
    assert.equal(pkg?.version, version, `${mode} lock`);
    assert.ok(pkg?.resolved?.endsWith(`/lodash-${version}.tgz`), `${mode}: ${pkg?.resolved}`);
    assert.match(pkg?.integrity ?? "", /^sha512-/, `${mode}: integrity`);
  }
});

test("Bash: 4.3 with no patch for Vulnerable, patches 001 to 026 for Naive, each with a checksum", () => {
  const entries = sums("targets/intranet/bash/SHA256SUMS");
  assert.equal(entries[0]?.file, "bash-4.3.tar.gz");
  assert.deepEqual(
    entries.slice(1).map((e) => e.file),
    Array.from({ length: 26 }, (_, i) => `bash43-${String(i + 1).padStart(3, "0")}`),
  );
  assert.equal(new Set(entries.map((e) => e.sha)).size, entries.length, "no checksum repeats");
});

test("ImageMagick: 7.1.0-49 (Vulnerable and Naive) and 7.1.2-25 (Fixed) sources, each with a checksum", () => {
  assert.deepEqual(sums("targets/converter/SHA256SUMS").map((s) => s.file), ["ImageMagick-7.1.0-49.tar.xz", "ImageMagick-7.1.2-25.tar.xz"]);
});

test("the root package-lock.json holds no lodash below 4.17.21 and no jquery", () => {
  const lock = JSON.parse(read("package-lock.json")) as { packages: Record<string, { version?: string }> };
  for (const [path, pkg] of Object.entries(lock.packages)) {
    const name = path.replace(/^.*node_modules\//, "");
    assert.ok(name !== "jquery" && !name.startsWith("jquery/"), `jquery at ${path}`);
    if (name === "lodash") {
      const [maj, min, patch] = (pkg.version ?? "0.0.0").split(".").map(Number) as [number, number, number];
      assert.ok(maj > 4 || (maj === 4 && (min > 17 || (min === 17 && patch >= 21))), `lodash ${pkg.version} at ${path}`);
    }
  }
});
