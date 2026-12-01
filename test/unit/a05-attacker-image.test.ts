import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// git-dumper (exposed-git) comes from PyPI, so every package in its venv is pinned, not only git-dumper, and each by
// the SHA-256 of its files on PyPI: a rebuild installs exactly the files that were tested, or fails.

const read = (path: string) => readFileSync(new URL(`../../attacker/${path}`, import.meta.url), "utf8");

test("the git-dumper venv installs with --require-hashes from a requirements file that pins every package by version and hash", () => {
  const dockerfile = read("Dockerfile");
  assert.match(dockerfile, /^COPY git-dumper-requirements\.txt \/tmp\/git-dumper-requirements\.txt$/m);
  const install = /pip install ([^\n]*)/.exec(dockerfile)?.[1] ?? "";
  assert.match(install, /(^| )--require-hashes( |$)/, install);
  assert.match(install, /(^| )--no-deps( |$)/, `every package is listed, nothing resolved: ${install}`);
  assert.match(install, /(^| )-r \/tmp\/git-dumper-requirements\.txt( |$)/, install);
  assert.doesNotMatch(install, /(^| )-c /, "no constraints file: pip takes hashes only from requirements");
  // One requirement per entry: `name==version`, then its `--hash=sha256:<64 hex>` continuation lines.
  const text = read("git-dumper-requirements.txt").replace(/\\\n\s*/g, " ");
  const entries = text.split("\n").filter((l) => l.trim() !== "" && !l.startsWith("#"));
  assert.ok(entries.length >= 10, `the dependencies are listed, got ${entries.length}`);
  const names: string[] = [];
  for (const entry of entries) {
    const [pin, ...hashes] = entry.trim().split(/\s+/);
    assert.match(pin!, /^[A-Za-z0-9_.-]+==[0-9][0-9A-Za-z.]*$/, entry.slice(0, 80));
    assert.ok(hashes.length >= 1, `${pin}: at least one hash`);
    for (const h of hashes) assert.match(h, /^--hash=sha256:[0-9a-f]{64}$/, `${pin}: ${h}`);
    names.push(pin!.split("==")[0]!.toLowerCase());
  }
  for (const pkg of ["git-dumper", "dulwich", "requests", "urllib3", "cryptography", "beautifulsoup4"]) assert.ok(names.includes(pkg), pkg);
  assert.ok(entries.some((e) => e.startsWith("git-dumper==1.0.9 ")), "git-dumper 1.0.9");
  assert.equal(new Set(names).size, names.length, "no package twice");
});
