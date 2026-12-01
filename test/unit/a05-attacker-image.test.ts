import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// git-dumper (exposed-git) comes from PyPI, so every package in its venv is pinned, not only git-dumper:
// a rebuild installs the same versions that were tested, or fails.

const read = (path: string) => readFileSync(new URL(`../../attacker/${path}`, import.meta.url), "utf8");

test("the git-dumper venv installs from a constraints file that pins every package", () => {
  const dockerfile = read("Dockerfile");
  assert.match(dockerfile, /^COPY git-dumper-constraints\.txt \/tmp\/git-dumper-constraints\.txt$/m);
  assert.match(dockerfile, /pip install [^\n]*-c \/tmp\/git-dumper-constraints\.txt git-dumper==1\.0\.9/);
  const lines = read("git-dumper-constraints.txt").split("\n").filter((l) => l.trim() !== "" && !l.startsWith("#"));
  assert.ok(lines.length >= 10, `the dependencies are listed, got ${lines.length}`);
  for (const line of lines) assert.match(line, /^[A-Za-z0-9_.-]+==[0-9][0-9A-Za-z.]*$/, line);
  const names = lines.map((l) => l.split("==")[0]!.toLowerCase());
  for (const pkg of ["git-dumper", "dulwich", "requests", "urllib3", "cryptography", "beautifulsoup4"]) assert.ok(names.includes(pkg), pkg);
  assert.equal(new Set(names).size, names.length, "no package twice");
});
