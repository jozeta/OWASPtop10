import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// CLAUDE.md: "Why quotes the exact flawed line, Fix centres on the real diff". Every line of a
// ```ts fence in an A03 lesson must appear byte-for-byte in that variant's source files.
const ROOT = new URL("../../", import.meta.url).pathname;

function lessons(dir: string): string[] {
  return readdirSync(join(ROOT, "content/A03", dir)).map((f) => join(ROOT, "content/A03", dir, f));
}

for (const file of [...lessons("sql-injection"), ...lessons("nosql-injection")]) {
  test(`${file.split("/content/")[1]}: every quoted ts line is a real source line`, () => {
    const text = readFileSync(file, "utf8");
    const source = /^source:\s*(\S+)/m.exec(text)?.[1];
    assert.ok(source, "front matter has source");
    const dir = join(ROOT, "targets", source);
    const code = readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("\n");
    const fences = [...text.matchAll(/^```ts\n([\s\S]*?)^```/gm)].map((m) => m[1]!);
    assert.ok(fences.length >= 1, "has a ts fence");
    for (const fence of fences) {
      for (const line of fence.split("\n")) {
        const l = line.trim();
        if (l === "" || l.startsWith("//")) continue;
        assert.ok(code.includes(l), `not in ${source}: ${l}`);
      }
    }
  });
}
