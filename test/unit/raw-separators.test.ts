// No lesson and no target variant file holds a raw U+2028, U+2029 or U+0085: where the text means the escape (`\u2028`),
// it must be the six characters, not the character itself, which is invisible in an editor and a line break to some
// readers (JavaScript before ES2019, some log tools). Writing tools can turn escape text into the real character.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../..", import.meta.url).pathname;
const RAW = /[\u2028\u2029\u0085]/u;

/** Every file under `dir` (recursively), skipping node_modules. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const VARIANT_DIRS = readdirSync(join(ROOT, "targets"))
  .map((t) => join(ROOT, "targets", t, "src", "variants"))
  .filter((d) => {
    try {
      return statSync(d).isDirectory();
    } catch {
      return false;
    }
  });

test("no lesson and no variant file holds a raw U+2028, U+2029 or U+0085", () => {
  const checked = [...files(join(ROOT, "content")).filter((f) => f.endsWith(".md")), ...VARIANT_DIRS.flatMap(files)];
  assert.ok(checked.some((f) => f.endsWith("log-injection/fixed.php")), "the intranet's variants are checked");
  const bad = checked.filter((f) => RAW.test(readFileSync(f, "utf8"))).map((f) => f.slice(ROOT.length));
  assert.deepEqual(bad, []);
});
