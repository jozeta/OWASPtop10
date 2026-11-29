import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// john-dump.py writes the John file and empties the pot file that belongs to it (same name, .pot): the
// attacker's home is a tmpfs that outlives a rehearsal, and old cracks would make the talk print
// "No password hashes left to crack".
const tool = new URL("../../attacker/tools/john-dump.py", import.meta.url).pathname;
const hasPython = spawnSync("python3", ["-c", "1"]).status === 0;

test("john-dump.py empties the pot file that belongs to the dump file it writes", { skip: !hasPython && "python3 missing" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "john-pot-"));
  try {
    const file = join(dir, "md5-unsalted-vulnerable.txt");
    const pot = join(dir, "md5-unsalted-vulnerable.pot");
    const other = join(dir, "md5-unsalted-naive.pot");
    writeFileSync(pot, "$dynamic_0$abc:password\n");
    writeFileSync(other, "keep\n");
    const code = `
import importlib.util
spec = importlib.util.spec_from_file_location("john_dump", ${JSON.stringify(tool)})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
mod.write_dump(${JSON.stringify(file)}, ["a:b"])
`;
    const r = spawnSync("python3", ["-I", "-c", code], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(file, "utf8"), "a:b\n");
    assert.equal(readFileSync(pot, "utf8"), "", "a rehearsal's cracks do not outlive the new dump");
    assert.equal(readFileSync(other, "utf8"), "keep\n", "another mode's pot is left alone");
    assert.deepEqual(readdirSync(dir).sort(), ["md5-unsalted-naive.pot", "md5-unsalted-vulnerable.pot", "md5-unsalted-vulnerable.txt"]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
