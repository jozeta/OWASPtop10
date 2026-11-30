import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffModes, modeFile } from "../../presenter/src/diff.ts";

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
