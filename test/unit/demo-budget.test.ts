import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { followMode } from "../../presenter/shared/attacker-web.ts";
import { CHAINS_DIR } from "../../presenter/src/content/load.ts";
import { demoStep, parseVariant } from "../../presenter/src/content/parse.ts";
import { VARS } from "../helpers/presenter.ts";
import { MAX_DISTINCT, MAX_TOTAL, demoBudget } from "../helpers/demo-budget.ts";

const CONTENT_DIR = fileURLToPath(new URL("../../content", import.meta.url));

const files: string[] = [];
const walk = (dir: string) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (dir !== CONTENT_DIR || e.name !== CHAINS_DIR) walk(join(dir, e.name)); // the breach chains are no lessons
    }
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
  `---\nid: x\ncategory: A01\nvulnerability: v\ntitle: t\ntarget: portal\nentry: login\nmodes: vulnerable, naive, fixed\ncwe: CWE-1\nseverity: 3\nseverity_reason: r\nsummary-vulnerability: v\nsummary-exploit: e\nsummary-fix: f\ncheatsheet: https://example.org\nsource: portal/src/variants/x\n${Array.from({ length: fields }, (_, i) => `guide-${i + 1}-field: customer\n`).join("")}---\n## What\n\n## Demo\n\n${demo}\n\n## Why\n\n## Fix\n\n## Recap\n\n[CWE-1](https://cwe.mitre.org/data/definitions/1.html)\n`;
const fence = (where: string, text: string) => `\`\`\`${where}\n${text}\n\`\`\``;

test("demoBudget: three sign-ins that differ only in the mode word count one distinct, three in all", () => {
  const demo = ["vulnerable", "naive", "fixed"].map((m) => fence("victim", `anna ${m}`)).join("\n\n");
  assert.deepEqual(demoBudget(lesson(demo, 3), "x.md"), { total: 3, distinct: 1 });
});

test("demoBudget: a victim fence counts like any other, a mode word inside a longer word is not a mode word", () => {
  const demo = [fence("victim", "anna"), fence("victim-link", "invoices/4"), fence("attacker-terminal", "echo fixedly"), fence("attacker-terminal", "echo naive")].join("\n\n");
  assert.deepEqual(demoBudget(lesson(demo), "x.md"), { total: 4, distinct: 4 });
});

test("demoBudget: a mode word after a hyphen or a slash is a mode word (per-mode files and paths)", () => {
  const demo = ["vulnerable", "naive", "fixed"].map((m) => fence("attacker-terminal", `john --pot=~/md5-${m}.pot ~/md5-${m}.txt v/x/${m}/`)).join("\n\n");
  assert.deepEqual(demoBudget(lesson(demo, 0), "x.md"), { total: 3, distinct: 1 });
});

test("every live lesson is covered", () => {
  assert.equal(lessons.length, 100);
  assert.equal(new Set(lessons.map((l) => l.id)).size, lessons.length);
});

test("every lesson is within budget (distinct <= 10, total <= 18)", () => {
  for (const l of lessons) {
    assert.ok(l.distinct <= MAX_DISTINCT && l.total <= MAX_TOTAL, `${l.id}: ${l.total} fences, ${l.distinct} distinct; the budget is ${MAX_TOTAL} and ${MAX_DISTINCT}`);
  }
});

/**
 * The victim fences that are typed into a text area and keep their line breaks: LLM01's review, whose payload is the
 * gate's own text, line breaks included (it closes a `</reviews>` tag on a line of its own). Every other fence is one line.
 */
const MULTILINE_VICTIM = ["review-summary-injection"];

test("every fence is valid, on one line (but a review typed into a text area), in every mode of its lesson", () => {
  const host = VARS.collector;
  for (const l of lessons) {
    for (const c of demoStep(l.variant).commands) {
      for (const mode of l.variant.meta.modes) {
        const text = followMode(c.text, host, mode);
        const multiline = c.where === "victim" && MULTILINE_VICTIM.includes(l.id);
        if (!multiline) assert.ok(!text.includes("\n"), `${l.id}: a ${c.where} fence is not one line in ${mode}: ${text}`);
        if (text === c.text) continue; // as written, the parser has already checked it
        // Re-parse the lesson with the fence as this mode makes it: the parser's own fence checks.
        const literal = (s: string) => s.replaceAll("{{", "\\{{");
        const source = l.source.replaceAll("{{collector}}", host).replaceAll(literal(c.text), () => literal(text));
        assert.doesNotThrow(() => parseVariant(source, l.file, VARS), `${l.id}: a ${c.where} fence fails the parser's checks in ${mode}: ${text}`);
      }
    }
  }
});
