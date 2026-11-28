import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// CLAUDE.md: "Why quotes the exact flawed line, Fix centres on the real diff". Every line of a
// ```ts fence under "## Why" must appear byte-for-byte in the variant's vulnerable.ts, and every
// line of one under "## Fix" in its fixed.ts: a Fix quote that only exists in the vulnerable file
// (or the other way round) fails.
const ROOT = new URL("../../", import.meta.url).pathname;
const QUOTED_FROM = { Why: "vulnerable.ts", Fix: "fixed.ts" } as const;

function lessons(dir: string): string[] {
  return readdirSync(join(ROOT, "content/A03", dir)).map((f) => join(ROOT, "content/A03", dir, f));
}

/** The body of the `## <name>` step, up to the next `## ` heading. */
function step(text: string, name: string): string {
  const start = text.search(new RegExp(`^## ${name}$`, "m"));
  assert.ok(start >= 0, `has a ## ${name} step`);
  const rest = text.slice(start + name.length + 3);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

for (const file of [...lessons("sql-injection"), ...lessons("nosql-injection"), ...lessons("xss")]) {
  test(`${file.split("/content/")[1]}: Why quotes vulnerable.ts and Fix quotes fixed.ts, line for line`, () => {
    const text = readFileSync(file, "utf8");
    const source = /^source:\s*(\S+)/m.exec(text)?.[1];
    assert.ok(source, "front matter has source");
    for (const [name, sourceFile] of Object.entries(QUOTED_FROM)) {
      const code = readFileSync(join(ROOT, "targets", source, sourceFile), "utf8");
      const fences = [...step(text, name).matchAll(/^```ts\n([\s\S]*?)^```/gm)].map((m) => m[1]!);
      assert.ok(fences.length >= 1, `${name} has a ts fence`);
      for (const fence of fences) {
        for (const line of fence.split("\n")) {
          const l = line.trim();
          if (l === "" || l.startsWith("//")) continue;
          assert.ok(code.includes(l), `${name} quotes a line that is not in ${source}/${sourceFile}: ${l}`);
        }
      }
    }
  });
}
