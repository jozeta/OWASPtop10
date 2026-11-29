import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { followMode } from "../../presenter/shared/attacker-web.ts";
import { demoStep, parseVariant } from "../../presenter/src/content/parse.ts";
import { VARS } from "../helpers/presenter.ts";
import { MAX_DISTINCT, MAX_TOTAL, demoBudget } from "./demo-budget.ts";

const CONTENT_DIR = fileURLToPath(new URL("../../content", import.meta.url));

/**
 * The lessons whose Demo is over budget today (measured on 626b227). Each category task removes
 * its ids as it cuts them; the ratchet below fails when a listed lesson is within budget. The
 * last task deletes this constant.
 */
const OVER_BUDGET: ReadonlySet<string> = new Set([
  "horizontal-password",
  "missing-function-check",
  "mass-assignment",
  "csrf-token-unchecked",
  "predictable-reset-token",
  "ssrf-redirect",
  "ssrf-link-preview",
  "ssrf-blind-callback",
  "ssrf-file-read",
  "ssrf-ip-encoding",
  "ssrf-cloud-metadata",
  "ssrf-port-scan",
  "ssrf-gopher-redis",
]);

const files: string[] = [];
const walk = (dir: string) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(dir, e.name));
    else if (e.name.endsWith(".md")) files.push(join(dir, e.name));
  }
};
walk(CONTENT_DIR);
const lessons = files.sort().map((file) => {
  const source = readFileSync(file, "utf8");
  const variant = parseVariant(source, file, VARS);
  return { file, source, variant, id: variant.meta.id, ...demoBudget(source, file) };
});

const lesson = (demo: string, fields = 1) =>
  `---\nid: x\ncategory: A01\nvulnerability: v\ntitle: t\ntarget: portal\nentry: login\nmodes: vulnerable, naive, fixed\ncwe: CWE-1\nseverity: 3\nseverity_reason: r\ncheatsheet: https://example.org\nsource: portal/src/variants/x\n${Array.from({ length: fields }, (_, i) => `guide-${i + 1}-field: customer\n`).join("")}---\n## What\n\n## Demo\n\n${demo}\n\n## Why\n\n## Fix\n\n## Recap\n`;
const fence = (where: string, text: string) => `\`\`\`${where}\n${text}\n\`\`\``;

test("demoBudget: three sign-ins that differ only in the mode word count one distinct, three in all", () => {
  const demo = ["vulnerable", "naive", "fixed"].map((m) => fence("victim", `anna ${m}`)).join("\n\n");
  assert.deepEqual(demoBudget(lesson(demo, 3), "x.md"), { total: 3, distinct: 1 });
});

test("demoBudget: a victim fence counts like any other, a mode word inside a longer word is not a mode word", () => {
  const demo = [fence("victim", "anna"), fence("victim-link", "invoices/4"), fence("attacker-terminal", "echo fixedly"), fence("attacker-terminal", "echo naive")].join("\n\n");
  assert.deepEqual(demoBudget(lesson(demo), "x.md"), { total: 4, distinct: 4 });
});

test("every live lesson is covered", () => {
  assert.equal(lessons.length, 57);
  assert.equal(new Set(lessons.map((l) => l.id)).size, lessons.length);
});

test("OVER_BUDGET lists only lessons that exist", () => {
  const ids = new Set(lessons.map((l) => l.id));
  for (const id of OVER_BUDGET) assert.ok(ids.has(id), `${id} is not a lesson`);
});

test("every lesson not listed is within budget (distinct <= 10, total <= 18)", () => {
  for (const l of lessons.filter((x) => !OVER_BUDGET.has(x.id))) {
    assert.ok(l.distinct <= MAX_DISTINCT && l.total <= MAX_TOTAL, `${l.id}: ${l.total} fences, ${l.distinct} distinct; the budget is ${MAX_TOTAL} and ${MAX_DISTINCT}`);
  }
});

test("a lesson within budget is not listed as over budget", () => {
  for (const l of lessons.filter((x) => OVER_BUDGET.has(x.id))) {
    assert.ok(l.distinct > MAX_DISTINCT || l.total > MAX_TOTAL, `${l.id} is within budget (${l.total}, ${l.distinct}): remove it from OVER_BUDGET`);
  }
});

test("every fence is valid, on one line, in every mode of its lesson", () => {
  const host = VARS.collector;
  for (const l of lessons) {
    for (const c of demoStep(l.variant).commands) {
      for (const mode of l.variant.meta.modes) {
        const text = followMode(c.text, host, mode);
        assert.ok(!text.includes("\n"), `${l.id}: a ${c.where} fence is not one line in ${mode}: ${text}`);
        if (text === c.text) continue; // as written, the parser has already checked it
        // Re-parse the lesson with the fence as this mode makes it: the parser's own fence checks.
        const literal = (s: string) => s.replaceAll("{{", "\\{{");
        const source = l.source.replaceAll("{{collector}}", host).replaceAll(literal(c.text), literal(text));
        assert.doesNotThrow(() => parseVariant(source, l.file, VARS), `${l.id}: a ${c.where} fence fails the parser's checks in ${mode}: ${text}`);
      }
    }
  }
});
