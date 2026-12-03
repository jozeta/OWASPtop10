import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { diffModes, firstCodeChange, isCommentOnly, modeFile } from "../../presenter/src/diff.ts";
import type { DiffLine } from "../../presenter/src/diff.ts";

const del = (text: string): DiffLine => ({ type: "del", text });
const add = (text: string): DiffLine => ({ type: "add", text });
const same = (text: string): DiffLine => ({ type: "same", text });

test("firstCodeChange skips changes that are only comments, blank lines or the PHP opening tag", () => {
  // A PHP header: the marker comment and the fixed comment change, then the code.
  assert.equal(firstCodeChange([del("<?php // VULNERABLE ON PURPOSE: A01 x"), del("// joined as it is"), add("<?php"), add("// Fixed: checked"), same("declare(strict_types=1);"), same(""), del("return read("), add("return read(static function () {")]), 6);
  // A TypeScript // block, a /* */ block and blank lines.
  assert.equal(firstCodeChange([del("// VULNERABLE ON PURPOSE: A03 x"), add("/**"), add(" * Fixed."), add(" */"), add(""), same("import x from './x.ts';"), del("const q = a + b;"), add("const q = '?';")]), 6);
  // A # header (shell, Python, a PHP # comment).
  assert.equal(firstCodeChange([del("# VULNERABLE ON PURPOSE"), add("# fixed"), del("eval($x);"), add("calc($x);")]), 2);
  // Only comments changed: the first change.
  assert.equal(firstCodeChange([same("x();"), del("// old note"), add("// new note")]), 1);
  // No change at all.
  assert.equal(firstCodeChange([same("x();")]), -1);
  // `<?php // x` is a comment-only line; `<?php echo 1;` is code.
  assert.equal(isCommentOnly("<?php // x"), true);
  assert.equal(isCommentOnly("<?php"), true);
  assert.equal(isCommentOnly("<?php echo 1;"), false);
  assert.equal(isCommentOnly("   * a doc line"), true);
  assert.equal(isCommentOnly("  "), true);
  assert.equal(isCommentOnly("const a = 1; // trailing"), false);
});

test("every variant's vulnerable → fixed diff opens on a line of code, not a comment", async () => {
  const targets = fileURLToPath(new URL("../../targets", import.meta.url));
  const problems: string[] = [];
  let checked = 0;
  for (const system of readdirSync(targets)) {
    const variants = join(targets, system, "src/variants");
    if (!existsSync(variants)) continue;
    for (const v of readdirSync(variants, { withFileTypes: true })) {
      if (!v.isDirectory()) continue;
      const dir = join(variants, v.name);
      const files = readdirSync(dir);
      if (!files.some((f) => f.startsWith("vulnerable.")) || !files.some((f) => f.startsWith("fixed."))) continue;
      const lines = await diffModes(dir, "vulnerable", "fixed");
      const at = firstCodeChange(lines);
      checked += 1;
      if (at < 0 || isCommentOnly(lines[at]!.text)) problems.push(`${system}/${v.name}: ${at < 0 ? "no change" : JSON.stringify(lines[at]!.text)}`);
    }
  }
  assert.ok(checked > 40, `checked ${checked} variants`);
  assert.deepEqual(problems, []);
});

test("diffModes compares the <mode>.* files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "diff-"));
  try {
    await writeFile(join(dir, "vulnerable.ts"), "a\nquery = 'x' + input\nz\n");
    await writeFile(join(dir, "fixed.ts"), "a\nquery = '?'\nparams = [input]\nz\n");
    assert.deepEqual(await diffModes(dir, "vulnerable", "fixed"), [
      { type: "same", text: "a" },
      { type: "del", text: "query = 'x' + input" },
      { type: "add", text: "query = '?'" },
      { type: "add", text: "params = [input]" },
      { type: "same", text: "z" },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("modeFile names the <mode>.* file the diff reads (the fix slide shows it)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "diff-"));
  try {
    await writeFile(join(dir, "vulnerable.php"), "a\n");
    await writeFile(join(dir, "fixed.php"), "b\n");
    await writeFile(join(dir, "fixed-notes.txt"), "c\n");
    assert.equal(await modeFile(dir, "vulnerable"), "vulnerable.php");
    assert.equal(await modeFile(dir, "fixed"), "fixed.php");
    await assert.rejects(modeFile(dir, "naive"), /naive/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("diffModes fails clearly when a mode file is missing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "diff-"));
  try {
    await writeFile(join(dir, "vulnerable.ts"), "a\n");
    await assert.rejects(diffModes(dir, "vulnerable", "fixed"), /fixed/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a folder of Apache .conf mode files beside PHP diffs the .conf pair, and # lines count as comments", async () => {
  const dir = await mkdtemp(join(tmpdir(), "diff-"));
  try {
    await writeFile(join(dir, "vulnerable.conf"), "# VULNERABLE ON PURPOSE: A05 exposed-git\nAlias /v/x/vulnerable/ /var/www/h/\nOptions +Indexes\n");
    await writeFile(join(dir, "fixed.conf"), "# Fixed: no listings.\nAlias /v/x/fixed/ /var/www/h/\nOptions -Indexes\n");
    await writeFile(join(dir, "router.php"), "<?php\necho 'x';\n");
    assert.equal(await modeFile(dir, "vulnerable"), "vulnerable.conf");
    assert.equal(await modeFile(dir, "fixed"), "fixed.conf");
    const lines = await diffModes(dir, "vulnerable", "fixed");
    assert.deepEqual(lines, [
      { type: "del", text: "# VULNERABLE ON PURPOSE: A05 exposed-git" },
      { type: "del", text: "Alias /v/x/vulnerable/ /var/www/h/" },
      { type: "del", text: "Options +Indexes" },
      { type: "add", text: "# Fixed: no listings." },
      { type: "add", text: "Alias /v/x/fixed/ /var/www/h/" },
      { type: "add", text: "Options -Indexes" },
    ]);
    assert.equal(isCommentOnly("# VULNERABLE ON PURPOSE: A05 exposed-git"), true);
    assert.equal(firstCodeChange(lines), 1, "the diff opens on the first directive, not the header comment");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("A06: a .cgi shebang is code (the interpreter is the fix), its # header a comment", async () => {
  assert.equal(isCommentOnly("#!/bin/bash"), false);
  assert.equal(isCommentOnly("#!/opt/bash-4.3.0/bin/bash"), false);
  assert.equal(isCommentOnly("# VULNERABLE ON PURPOSE: A06 shellshock-cgi"), true);
  const dir = fileURLToPath(new URL("../fixtures/lesson-quotes/cgi", import.meta.url));
  assert.equal(await modeFile(dir, "vulnerable"), "vulnerable.cgi");
  const lines = await diffModes(dir, "vulnerable", "fixed");
  const at = firstCodeChange(lines);
  assert.equal(lines[at]!.text, "#!/opt/bash-old/bin/bash", "the diff opens on the shebang");
});

test("A06: <mode>.package.json is the mode file, picked before a locks/ folder, and npm's \"//\" key is a comment", async () => {
  const dir = fileURLToPath(new URL("../fixtures/lesson-quotes/json", import.meta.url));
  assert.equal(await modeFile(dir, "vulnerable"), "vulnerable.package.json");
  assert.equal(await modeFile(dir, "fixed"), "fixed.package.json");
  assert.equal(isCommentOnly('  "//": "VULNERABLE ON PURPOSE: A06 lodash-pollution",'), true);
  assert.equal(isCommentOnly('  "lodash": "4.17.4"'), false);
  const lines = await diffModes(dir, "vulnerable", "fixed");
  assert.equal(lines[firstCodeChange(lines)]!.text, '    "lodash": "4.17.4"', "the diff opens on the version, not the header key");
});
