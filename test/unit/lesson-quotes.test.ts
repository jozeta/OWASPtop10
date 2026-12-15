import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

// CLAUDE.md: "Why quotes the exact flawed line, Fix centres on the real diff". Every line of a
// ```ts fence under "## Why" must appear byte-for-byte in the variant's vulnerable.* (or, fence by
// fence, in its naive.*, so Why can show what the naive fix got wrong), and every line of one under
// "## Fix" in its fixed.*: a Fix quote that only exists in the vulnerable file (or the other way
// round) fails.
const ROOT = new URL("../../", import.meta.url).pathname;
const QUOTED_FROM = { Why: ["vulnerable", "naive"], Fix: ["fixed"] } as const;
// A fence must quote at least one line this long, so it cannot pass on `}` and `)` alone.
const MIN_QUOTE = 8;
// A06: a Bash CGI mode file is quoted in `bash` fences, an npm manifest (`<mode>.package.json`) in `json` ones.
const FENCE_LANGUAGES: Record<string, string> = { ".ts": "ts", ".php": "php", ".conf": "apache", ".cgi": "bash", ".json": "json" };

/** The lesson files of `content/<category>/<dir>` (or of `<root>/<category>/<dir>`); none when it doesn't exist yet. */
function lessons(category: string, dir: string, root = join(ROOT, "content")): string[] {
  const path = join(root, category, dir);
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
 * `fixed.*`): the extension of `vulnerable.*` decides the fence language (`ts`, `php`, `apache` for `.conf`). Empty when fine.
 */
export function checkLessonQuotes(lessonText: string, sourceDir: string): string[] {
  const problems: string[] = [];
  const files = readdirSync(sourceDir);
  for (const [name, modes] of Object.entries(QUOTED_FROM)) {
    const vulnerable = files.find((f) => f.startsWith("vulnerable."));
    const ext = vulnerable ? extname(vulnerable) : "";
    const language = FENCE_LANGUAGES[ext];
    // The first mode's file must exist; the others (naive.*) count when they do.
    const sourceFiles = modes.map((mode) => files.find((f) => f.startsWith(`${mode}.`) && extname(f) === ext));
    if (!language || !sourceFiles[0]) {
      problems.push(`${name}: no vulnerable.ts/.php/.conf/.cgi/.json and ${modes[0]} file in ${sourceDir}`);
      continue;
    }
    const sources = sourceFiles.filter((f) => f !== undefined).map((f) => ({ file: f, code: readFileSync(join(sourceDir, f), "utf8") }));
    const where = sources.map((s) => s.file).join(" or ");
    const fences = [...step(lessonText, name).matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, "gm"))].map((m) => m[1]!);
    if (fences.length < 1) problems.push(`${name} has no ${language} fence`);
    for (const fence of fences) {
      const lines = fence.split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("//"));
      if (lines.length === 0) {
        problems.push(`${name} has a ${language} fence with no code line (empty, or comments only)`);
        continue;
      }
      if (!lines.some((l) => l.replace(/\s/g, "").length >= MIN_QUOTE)) {
        problems.push(`${name} has a ${language} fence with no quoted line of ${MIN_QUOTE}+ non-space characters: ${lines.join(" / ")}`);
      }
      // A fence quotes one file: report the lines missing from the file it matches best.
      const missing = sources.map(({ code }) => lines.filter((l) => !code.includes(l))).sort((a, b) => a.length - b.length)[0]!;
      for (const l of missing) problems.push(`${name} quotes a line that is not in ${where}: ${l}`);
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

test("checkLessonQuotes: a Why fence may quote naive.*, but each fence comes from one file", () => {
  const dir = join(ROOT, "test/fixtures/lesson-quotes/php");
  const VULN = '$out = shell_exec("ping " . $host);';
  const NAIVE = `$out = shell_exec('ping "' . $host . '"');`;
  const FIX = '$out = shell_exec("ping " . escapeshellarg($host));';
  const lesson = (...why: string[]) =>
    `## Why\n\n${why.map((w) => `\`\`\`php\n${w}\n\`\`\`\n\n`).join("")}## Fix\n\n\`\`\`php\n${FIX}\n\`\`\`\n\n## Recap\n`;
  assert.deepEqual(checkLessonQuotes(lesson(VULN, NAIVE), dir), [], "one fence from each file");
  const mixed = checkLessonQuotes(lesson(`${VULN}\n${NAIVE}`), dir);
  assert.equal(mixed.length, 1, mixed.join("\n"));
  assert.match(mixed[0]!, /^Why quotes a line that is not in vulnerable\.php or naive\.php/);
  // naive.* never counts for Fix
  const fixNaive = `## Why\n\n\`\`\`php\n${VULN}\n\`\`\`\n\n## Fix\n\n\`\`\`php\n${NAIVE}\n\`\`\`\n`;
  assert.match(checkLessonQuotes(fixNaive, dir)[0]!, /^Fix quotes a line that is not in fixed\.php: /);
});

test("checkLessonQuotes: a fence with no code line, or only trivial lines, is reported", () => {
  const dir = join(ROOT, "test/fixtures/lesson-quotes/php");
  const FIX = '$out = shell_exec("ping " . escapeshellarg($host));';
  const lesson = (why: string) => `## Why\n\n\`\`\`php\n${why}\n\`\`\`\n\n## Fix\n\n\`\`\`php\n${FIX}\n\`\`\`\n\n## Recap\n`;
  for (const empty of ["", "// only a comment\n// and another"]) {
    const problems = checkLessonQuotes(lesson(empty), dir);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0]!, /^Why has a php fence with no code line/);
  }
  const short = checkLessonQuotes(lesson("<?php"), dir);
  assert.equal(short.length, 1, short.join("\n"));
  assert.match(short[0]!, /^Why has a php fence with no quoted line of 8\+ non-space characters/);
  // one long line is enough; short lines may sit beside it
  assert.deepEqual(checkLessonQuotes(lesson('$out = shell_exec("ping " . $host);'), dir), []);
});

test("lessons reads an A01 lesson directory, and every lesson in it is checked", () => {
  const files = lessons("A01", "idor", join(ROOT, "test/fixtures/lesson-quotes/content"));
  assert.deepEqual(files.map((f) => f.split("/lesson-quotes/")[1]), ["content/A01/idor/fixture.md"]);
  assert.deepEqual(checkLessonQuotes(readFileSync(files[0]!, "utf8"), join(ROOT, "test/fixtures/lesson-quotes/php")), []);
  assert.deepEqual(lessons("A01", "no-such-dir"), []);
});

const A03 = ["sql-injection", "nosql-injection", "xss", "command-injection", "ssti"];
const A01 = ["idor", "privilege-escalation", "function-level", "forced-browsing", "mass-assignment", "path-traversal", "csrf", "open-redirect"];

const A07 = ["brute-force", "credential-stuffing", "password-spraying", "user-enumeration", "session-management", "password-reset", "mfa"];

const A02 = ["cleartext-transport", "password-storage", "encryption-mode", "key-management", "jwt", "randomness", "client-storage"];

const A10 = ["internal-services", "cloud-metadata", "port-scanning", "blind-ssrf", "filter-bypass", "local-files", "protocol-smuggling"];

const A05 = ["default-credentials", "error-handling", "debug-features", "exposed-files", "xxe", "cloud-storage", "cors", "clickjacking"];

const A06 = ["server-libraries", "client-libraries", "appliance-firmware", "image-processing"];
// A08's lesson directories (the plan's lesson table): one per lesson, filled by Tasks 4–9.
const A08 = ["cookie-integrity", "webhooks", "third-party-scripts", "deserialization", "supply-chain", "update-integrity"];
// A04's lesson directories (the plan's lesson table, R16): filled by Tasks 3–9.
const A04 = ["price-integrity", "promotions", "workflow", "loyalty", "race-conditions", "reset-links"];

// A09's lesson directories (the plan's lesson table, R14): one per lesson, filled by Tasks 3–7.
const A09 = ["missing-logging", "sensitive-data", "log-injection", "alerting", "log-integrity"];

test("every directory under content/A09 is one of A09's, so its lessons' quotes are checked (P-F9)", () => {
  const root = join(ROOT, "content", "A09");
  const dirs = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
  for (const d of dirs) assert.ok(A09.includes(d), `content/A09/${d} is not in A09`);
});

// A10:2025's own lesson directories (the two new lessons of the 2025 lab; verbose-errors keeps its A05 home).
const A10_2025 = ["fail-open", "error-cleanup"];

test("every directory under content/A10-2025 is one of A10:2025's, so its lessons' quotes are checked (P-F5)", () => {
  const root = join(ROOT, "content", "A10-2025");
  const dirs = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
  for (const d of dirs) assert.ok(A10_2025.includes(d), `content/A10-2025/${d} is not in A10_2025`);
});

// API4:2023's own lesson directory (the API lab's sms-cost-amplification).
const API4_2023 = ["resource-consumption"];

test("every directory under content/API4-2023 is one of API4:2023's, so its lessons' quotes are checked (P-F13)", () => {
  const root = join(ROOT, "content", "API4-2023");
  const dirs = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
  for (const d of dirs) assert.ok(API4_2023.includes(d), `content/API4-2023/${d} is not in API4_2023`);
});

// API9:2023's own lesson directory (the API lab's shadow-api-version).
const API9_2023 = ["inventory"];

test("every directory under content/API9-2023 is one of API9:2023's, so its lessons' quotes are checked (P-F13)", () => {
  const root = join(ROOT, "content", "API9-2023");
  const dirs = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
  for (const d of dirs) assert.ok(API9_2023.includes(d), `content/API9-2023/${d} is not in API9_2023`);
});

// The LLM lab's lesson directories, per category (plan Global Constraints): each lesson's own home folder.
const LLM: Readonly<Record<string, readonly string[]>> = {
  "LLM01-2025": ["prompt-injection"],
  "LLM02-2025": ["sensitive-disclosure"],
  "LLM05-2025": ["output-handling"],
  "LLM06-2025": ["excessive-agency"],
  "LLM07-2025": ["prompt-leakage"],
};

test("every directory under content/LLM*-2025 is one of its category's, so its lessons' quotes are checked", () => {
  const llmFolders = readdirSync(join(ROOT, "content"), { withFileTypes: true }).filter((d) => d.isDirectory() && /^LLM\d{2}-2025$/.test(d.name)).map((d) => d.name);
  assert.ok(llmFolders.includes("LLM02-2025"));
  for (const cat of llmFolders) {
    const dirs = readdirSync(join(ROOT, "content", cat), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    for (const d of dirs) assert.ok((LLM[cat] ?? []).includes(d), `content/${cat}/${d} is not in LLM`);
  }
});

// The CI/CD lab's lesson directories, per category (P-F14): each lesson's own home folder.
const CICD: Readonly<Record<string, readonly string[]>> = {
  "CICD-SEC-1": ["flow-control"],
  "CICD-SEC-2": ["identity"],
  "CICD-SEC-4": ["poisoned-pipeline"],
  "CICD-SEC-10": ["logging"],
};

test("every directory under content/CICD-SEC-* is one of its category's, so its lessons' quotes are checked", () => {
  const folders = readdirSync(join(ROOT, "content"), { withFileTypes: true }).filter((d) => d.isDirectory() && /^CICD-SEC-\d{1,2}$/.test(d.name)).map((d) => d.name);
  assert.ok(folders.includes("CICD-SEC-4"));
  for (const cat of folders) {
    const dirs = readdirSync(join(ROOT, "content", cat), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    for (const d of dirs) assert.ok((CICD[cat] ?? []).includes(d), `content/${cat}/${d} is not in CICD`);
  }
});

test("the A04 lesson directories are the six the plan names", () => {
  assert.deepEqual(A04, ["price-integrity", "promotions", "workflow", "loyalty", "race-conditions", "reset-links"]);
});

test("checkLessonQuotes: a bash fence is checked against the variant's .cgi files, the shebang included", () => {
  const dir = join(ROOT, "test/fixtures/lesson-quotes/cgi");
  const lesson = (why: string[], fix: string) => `## Why\n\n${why.map((w) => `\`\`\`bash\n${w}\n\`\`\`\n\n`).join("")}## Fix\n\n\`\`\`bash\n${fix}\n\`\`\`\n\n## Recap\n`;
  assert.deepEqual(checkLessonQuotes(lesson(["#!/opt/bash-old/bin/bash", "#!/opt/bash-patched/bin/bash"], "#!/bin/bash\nprintf 'Shell: GNU bash %s\\n' \"$BASH_VERSION\""), dir), []);
  assert.match(checkLessonQuotes(lesson(["#!/opt/bash-old/bin/bash"], "#!/opt/bash-old/bin/bash"), dir)[0]!, /^Fix quotes a line that is not in fixed\.cgi: #!\/opt\/bash-old\/bin\/bash$/);
});

test("checkLessonQuotes: a json fence is checked against the variant's <mode>.package.json, never a lockfile beside it", () => {
  const dir = join(ROOT, "test/fixtures/lesson-quotes/json");
  const lesson = (why: string[], fix: string) => `## Why\n\n${why.map((w) => `\`\`\`json\n${w}\n\`\`\`\n\n`).join("")}## Fix\n\n\`\`\`json\n${fix}\n\`\`\`\n\n## Recap\n`;
  assert.deepEqual(checkLessonQuotes(lesson(['"lodash": "4.17.4"', '"lodash": "4.17.10"'], '"lodash": "4.17.21"'), dir), []);
  assert.match(checkLessonQuotes(lesson(['"lodash": "4.17.21"'], '"lodash": "4.17.21"'), dir)[0]!, /^Why quotes a line that is not in vulnerable\.package\.json or naive\.package\.json: "lodash": "4\.17\.21"$/);
  // The lockfile's lines are not the manifest's.
  assert.match(checkLessonQuotes(lesson(['"lockfileVersion": 3'], '"lodash": "4.17.21"'), dir)[0]!, /^Why quotes a line that is not in/);
});

test("the A08 lesson directories are the six the plan names", () => {
  assert.deepEqual(A08, ["cookie-integrity", "webhooks", "third-party-scripts", "deserialization", "supply-chain", "update-integrity"]);
});

test("the A06 lesson directories are the four the plan names", () => {
  assert.deepEqual(A06, ["server-libraries", "client-libraries", "appliance-firmware", "image-processing"]);
});

test("checkLessonQuotes: an apache fence is checked against the variant's .conf files", () => {
  const dir = join(ROOT, "test/fixtures/lesson-quotes/conf");
  const VULN = "Options +Indexes";
  const NAIVE = "RedirectMatch 404 ^/v/fixture/naive/\\.git/$";
  const FIX = "Options -Indexes";
  const lesson = (why: string[], fix: string) => `## Why\n\n${why.map((w) => `\`\`\`apache\n${w}\n\`\`\`\n\n`).join("")}## Fix\n\n\`\`\`apache\n${fix}\n\`\`\`\n\n## Recap\n`;
  assert.deepEqual(checkLessonQuotes(lesson([VULN, NAIVE], FIX), dir), []);
  assert.match(checkLessonQuotes(lesson([FIX], FIX), dir)[0]!, /^Why quotes a line that is not in vulnerable\.conf or naive\.conf: Options -Indexes$/);
  assert.match(checkLessonQuotes(lesson([VULN], VULN), dir)[0]!, /^Fix quotes a line that is not in fixed\.conf: Options \+Indexes$/);
  // A ts or php fence is not an apache fence: the step then has none.
  assert.deepEqual(checkLessonQuotes(`## Why\n\n\`\`\`php\n${VULN}\n\`\`\`\n\n## Fix\n\n\`\`\`apache\n${FIX}\n\`\`\`\n`, dir), ["Why has no apache fence"]);
});

test("the A05 lesson directories are the eight the plan names", () => {
  assert.deepEqual(A05, ["default-credentials", "error-handling", "debug-features", "exposed-files", "xxe", "cloud-storage", "cors", "clickjacking"]);
});

for (const file of [...A03.map((d) => lessons("A03", d)), ...A01.map((d) => lessons("A01", d)), ...A02.map((d) => lessons("A02", d)), ...A05.map((d) => lessons("A05", d)), ...A06.map((d) => lessons("A06", d)), ...A08.map((d) => lessons("A08", d)), ...A04.map((d) => lessons("A04", d)), ...A09.map((d) => lessons("A09", d)), ...A07.map((d) => lessons("A07", d)), ...A10.map((d) => lessons("A10", d)), ...A10_2025.map((d) => lessons("A10-2025", d)), ...API4_2023.map((d) => lessons("API4-2023", d)), ...API9_2023.map((d) => lessons("API9-2023", d)), ...Object.entries(LLM).flatMap(([cat, ds]) => ds.map((d) => lessons(cat, d))), ...Object.entries(CICD).flatMap(([cat, ds]) => ds.map((d) => lessons(cat, d)))].flat()) {
  test(`${file.split("/content/")[1]}: Why quotes vulnerable.* and Fix quotes fixed.*, line for line`, () => {
    const text = readFileSync(file, "utf8");
    const source = /^source:\s*(\S+)/m.exec(text)?.[1];
    assert.ok(source, "front matter has source");
    assert.deepEqual(checkLessonQuotes(text, join(ROOT, "targets", source)), []);
  });
}
