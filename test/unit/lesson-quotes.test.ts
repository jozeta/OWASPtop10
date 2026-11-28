import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

// CLAUDE.md: "Why quotes the exact flawed line, Fix centres on the real diff". Every line of a
// ```ts fence under "## Why" must appear byte-for-byte in the variant's vulnerable.*, and every
// line of one under "## Fix" in its fixed.*: a Fix quote that only exists in the vulnerable file
// (or the other way round) fails.
const ROOT = new URL("../../", import.meta.url).pathname;
const QUOTED_FROM = { Why: "vulnerable", Fix: "fixed" } as const;
const FENCE_LANGUAGES: Record<string, string> = { ".ts": "ts", ".php": "php" };

function lessons(dir: string): string[] {
  const path = join(ROOT, "content/A03", dir);
  return existsSync(path) ? readdirSync(path).map((f) => join(path, f)) : [];
}

/** The body of the `## <name>` step, up to the next `## ` heading. */
function step(text: string, name: string): string {
  const start = text.search(new RegExp(`^## ${name}$`, "m"));
  assert.ok(start >= 0, `has a ## ${name} step`);
  const rest = text.slice(start + name.length + 3);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

/**
 * The problems of one lesson's quotes against the variant's source directory (`vulnerable.*`,
 * `fixed.*`): the extension of `vulnerable.*` decides the fence language (`ts`, `php`). Empty when fine.
 */
export function checkLessonQuotes(lessonText: string, sourceDir: string): string[] {
  const problems: string[] = [];
  const files = readdirSync(sourceDir);
  for (const [name, mode] of Object.entries(QUOTED_FROM)) {
    const vulnerable = files.find((f) => f.startsWith("vulnerable."));
    const ext = vulnerable ? extname(vulnerable) : "";
    const language = FENCE_LANGUAGES[ext];
    const sourceFile = files.find((f) => f.startsWith(`${mode}.`) && extname(f) === ext);
    if (!language || !sourceFile) {
      problems.push(`${name}: no vulnerable.ts/.php and ${mode} file in ${sourceDir}`);
      continue;
    }
    const code = readFileSync(join(sourceDir, sourceFile), "utf8");
    const fences = [...step(lessonText, name).matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, "gm"))].map((m) => m[1]!);
    if (fences.length < 1) problems.push(`${name} has no ${language} fence`);
    for (const fence of fences) {
      for (const line of fence.split("\n")) {
        const l = line.trim();
        if (l === "" || l.startsWith("//")) continue;
        if (!code.includes(l)) problems.push(`${name} quotes a line that is not in ${sourceFile}: ${l}`);
      }
    }
  }
  return problems;
}

test("checkLessonQuotes: a php Fix quote that only exists in fixed.php passes, in Why it is reported", () => {
  const dir = join(ROOT, "test/fixtures/lesson-quotes/php");
  const lesson = (why: string) =>
    `## Why\n\n\`\`\`php\n${why}\n\`\`\`\n\n## Fix\n\n\`\`\`php\n$out = shell_exec("ping " . escapeshellarg($host));\n\`\`\`\n\n## Recap\n`;
  assert.deepEqual(checkLessonQuotes(lesson('$out = shell_exec("ping " . $host);'), dir), []);
  const problems = checkLessonQuotes(lesson('$out = shell_exec("ping " . escapeshellarg($host));'), dir);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /^Why quotes a line that is not in vulnerable\.php/);
  // a Fix quote that only exists in vulnerable.php is reported too
  const swapped = `## Why\n\n\`\`\`php\n$out = shell_exec("ping " . $host);\n\`\`\`\n\n## Fix\n\n\`\`\`php\n$out = shell_exec("ping " . $host);\n\`\`\`\n`;
  assert.match(checkLessonQuotes(swapped, dir)[0]!, /^Fix quotes a line that is not in fixed\.php/);
});

for (const file of [
  ...lessons("sql-injection"),
  ...lessons("nosql-injection"),
  ...lessons("xss"),
  ...lessons("command-injection"),
  ...lessons("ssti"),
]) {
  test(`${file.split("/content/")[1]}: Why quotes vulnerable.* and Fix quotes fixed.*, line for line`, () => {
    const text = readFileSync(file, "utf8");
    const source = /^source:\s*(\S+)/m.exec(text)?.[1];
    assert.ok(source, "front matter has source");
    assert.deepEqual(checkLessonQuotes(text, join(ROOT, "targets", source)), []);
  });
}
