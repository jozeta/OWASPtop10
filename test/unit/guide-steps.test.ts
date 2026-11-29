import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CAPTION_MAX, FILL_MAX, shortCaption } from "../../presenter/src/content/guide.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { ContentError, demoStep, parseVariant } from "../../presenter/src/content/parse.ts";
import { renderMarkdown } from "../../presenter/src/content/render.ts";
import { VARS } from "../helpers/presenter.ts";

const CONTENT_DIR = fileURLToPath(new URL("../../content", import.meta.url));

const lesson = (demo: string, extra = "", modes = "vulnerable, naive, fixed", target = "portal") =>
  `---\nid: x\ncategory: A01\nvulnerability: v\ntitle: t\ntarget: ${target}\nentry: login\nmodes: ${modes}\ncwe: CWE-1\nseverity: 3\nseverity_reason: r\ncheatsheet: https://example.org\nsource: portal/src/variants/x\n${extra}---\n## What\n\n## Demo\n\n${demo}\n\n## Why\n\n## Fix\n\n## Recap\n`;
const fence = (where: string, text: string) => `\`\`\`${where}\n${text}\n\`\`\``;
const refused = (fn: () => unknown, re: RegExp, label?: string) =>
  assert.throws(fn, (e: unknown) => e instanceof ContentError && re.test(e.message), label);

/** Every victim step names its field; the fixtures here type into the first step's. */
const F1 = "guide-1-field: customer\n";

const FOUR = [
  "**1. Vulnerable.** Sign in as Anna. The customer name:",
  fence("victim", "anna.berg"),
  "Then open her invoice:",
  fence("victim-link", "invoices/4"),
  "**2. Naive fix.** The filter checks the number.",
  fence("attacker-terminal", "curl -s http://10.68.0.12:8082/x"),
  "**3. Fixed.** Have Erik follow the link.",
  fence("victim-bot", "erik-follows-portal-link login?next=/x"),
].join("\n\n");

test("one step per Demo fence, in order, with kind, text, figure index, mode and section", () => {
  const v = parseVariant(lesson(FOUR, F1), "x.md");
  assert.deepEqual(
    v.guide.map((s) => [s.n, s.where, s.figure, s.mode, s.section]),
    [
      [1, "victim", 0, "vulnerable", "Vulnerable"],
      [2, "victim-link", 1, "vulnerable", "Vulnerable"],
      [3, "attacker-terminal", 2, "naive", "Naive fix"],
      [4, "victim-bot", 3, "fixed", "Fixed"],
    ],
  );
  assert.equal(v.guide[3]!.botIndex, 0);
  assert.equal(v.guide[0]!.botIndex, undefined);
  assert.equal(v.guide[2]!.text, "curl -s http://10.68.0.12:8082/x");
});

test("a section without a mode name keeps the previous mode", () => {
  const v = parseVariant(lesson(["**1. Vulnerable.** A.", fence("victim-link", "a"), "**2. The same attack from the attacker box.** B.", fence("attacker-terminal", "id")].join("\n\n")), "x.md");
  assert.deepEqual(v.guide.map((s) => [s.mode, s.section]), [["vulnerable", "Vulnerable"], ["vulnerable", "The same attack from the attacker box"]]);
});

test("caption: front matter wins, then the paragraph before the fence without its section label, then the default", () => {
  const demo = ["**1. Vulnerable.** Sign in as Anna. The customer name:", fence("victim", "anna.berg"), fence("victim-link", "invoices/5"), fence("attacker-terminal", "id"), fence("attacker-terminal", "whoami")].join("\n\n");
  const v = parseVariant(lesson(demo, "guide-2: Erik's invoice.\n" + F1), "x.md");
  assert.deepEqual(v.guide.map((s) => [s.caption, s.captionFrom]), [
    ["Sign in as Anna. The customer name:", "prose"],
    ["Erik's invoice.", "front-matter"],
    ["Send this to the attacker terminal.", "default"],
    ["Send this to the attacker terminal.", "default"],
  ]);
});

test("prose after a fence is the next fence's caption only when it sits between them", () => {
  const v = parseVariant(lesson(["Para A.", fence("victim-link", "a"), "Para B.", fence("victim-link", "b")].join("\n\n")), "x.md");
  assert.deepEqual(v.guide.map((s) => s.caption), ["Para A.", "Para B."]);
});

test("shortCaption keeps the trailing sentences that fit in 240 characters", () => {
  assert.equal(shortCaption(`${"A".repeat(300)}. Short one. Last one.`), "Short one. Last one.");
  assert.ok(shortCaption("word ".repeat(80)).endsWith("…"));
  assert.ok(shortCaption("word ".repeat(80)).length <= CAPTION_MAX);
  assert.equal(shortCaption("  Short   text. "), "Short text.");
});

test("guide-<n> past the last step, guide-0, a malformed guide key and an empty guide value are ContentErrors", () => {
  refused(() => parseVariant(lesson(FOUR, "guide-7: Too far.\n"), "x.md"), /guide-7 names a step the Demo doesn't have \(it has 4\)/);
  refused(() => parseVariant(lesson(FOUR, "guide-0: Zero.\n"), "x.md"), /guide-0: guide steps count from 1/);
  refused(() => parseVariant(lesson(FOUR, "guide-2:\n"), "x.md"), /guide-2 is empty/);
  refused(() => parseVariant(lesson(FOUR, "guide-x: What.\n"), "x.md"), /unknown front matter key "guide-x"/);
  refused(() => parseVariant(lesson(FOUR, "guide-1-type: text\n"), "x.md"), /unknown front matter key "guide-1-type"/);
});

test("guide-<n>-field and -submit attach to victim steps only, with a valid name", () => {
  const v = parseVariant(lesson(FOUR, "guide-1-field: customer\nguide-1-submit: default\n"), "x.md");
  assert.equal(v.guide[0]!.field, "customer");
  assert.equal(v.guide[0]!.submit, "default");
  refused(() => parseVariant(lesson(FOUR, F1 + "guide-2-field: next\n"), "x.md"), /guide-2-field: step 2 is a victim-link, not a victim step/);
  refused(() => parseVariant(lesson(FOUR, "guide-1-field: a[href]\n"), "x.md"), /not a field name/);
  refused(() => parseVariant(lesson(FOUR, "guide-1-field: customer\nguide-1-submit: go now\n"), "x.md"), /not "default" or a button name/);
  refused(() => parseVariant(lesson(FOUR, "guide-1-submit: default\n"), "x.md"), /guide-1-submit needs guide-1-field/);
});

test("a victim fence longer than 4096 characters is a ContentError", () => {
  refused(() => parseVariant(lesson(fence("victim", "x".repeat(FILL_MAX + 1))), "x.md"), /longer than 4096/);
  assert.equal(parseVariant(lesson(fence("victim", "x".repeat(FILL_MAX)), F1), "x.md").guide.length, 1);
});

test("a section naming a mode the lesson doesn't offer is a ContentError", () => {
  refused(() => parseVariant(lesson(["**1. Vulnerable.** A.", fence("victim-link", "a"), "**2. Naive fix.** B.", fence("victim-link", "b")].join("\n\n"), "", "vulnerable, fixed"), "x.md"), /naive mode, which this lesson doesn't offer/);
});

test("captions are plain text: Markdown marks and inline code lose their syntax", () => {
  const v = parseVariant(lesson(["Open `invoices/4` **now**, [here](https://example.org).", fence("victim-link", "invoices/4")].join("\n\n")), "x.md");
  assert.equal(v.guide[0]!.caption, "Open invoices/4 now, here.");
});

test("every lesson in content/: steps match the Demo's commands and the rendered figures", async () => {
  const variants = (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants);
  assert.ok(variants.length >= 48);
  for (const v of variants) {
    const demo = demoStep(v);
    assert.deepEqual(v.guide.map((s) => [s.where, s.text]), demo.commands.map((c) => [c.where, c.text]), v.meta.id);
    const figures = [...renderMarkdown(demo.markdown).__html.matchAll(/<figure class="cmd" data-where="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(figures, v.guide.map((s) => s.where), v.meta.id);
    assert.ok(v.guide.every((s) => s.caption.length > 0 && s.caption.length <= CAPTION_MAX), v.meta.id);
    assert.ok(v.guide.every((s) => v.meta.modes.includes(s.mode)), v.meta.id);
  }
});

test("every victim step of every lesson names its field", async () => {
  const missing: string[] = [];
  for (const v of (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants)) {
    for (const s of v.guide) if (s.where === "victim" && s.field === undefined) missing.push(`${v.meta.id} step ${s.n}`);
  }
  assert.deepEqual(missing, []);
});

/** Every form control name a target's sources (or the attacker's pages) use, with FIELD_* constants resolved. */
function controlNames(dirs: string[]): Set<string> {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|php|html)$/.test(e.name)) files.push(p);
    }
  };
  for (const d of dirs) walk(d);
  const texts = files.map((f) => readFileSync(f, "utf8"));
  const constants = new Map<string, string>();
  for (const t of texts) for (const m of t.matchAll(/\b(FIELD_[A-Z_]+)\s*=\s*"([A-Za-z][\w-]*)"/g)) constants.set(m[1]!, m[2]!);
  const names = new Set<string>();
  for (const t of texts) {
    for (const m of t.matchAll(/name=\\?["']([A-Za-z][\w-]*)\\?["']/g)) names.add(m[1]!);
    for (const m of t.matchAll(/name="\$\{(FIELD_[A-Z_]+)\}"/g)) if (constants.has(m[1]!)) names.add(constants.get(m[1]!)!);
  }
  return names;
}

test("every named field exists in that lesson's target (or the attacker's pages) as a form control", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const attacker = controlNames([join(root, "attacker/pages")]);
  const byTarget = new Map<string, Set<string>>();
  const problems: string[] = [];
  for (const v of (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants)) {
    if (!byTarget.has(v.meta.target)) byTarget.set(v.meta.target, controlNames([join(root, "targets", v.meta.target, "src")]));
    const names = byTarget.get(v.meta.target)!;
    for (const s of v.guide) {
      if (s.field !== undefined && !names.has(s.field) && !attacker.has(s.field)) problems.push(`${v.meta.id} step ${s.n}: no control named ${s.field}`);
      if (s.submit !== undefined && s.submit !== "default" && !names.has(s.submit) && !attacker.has(s.submit)) problems.push(`${v.meta.id} step ${s.n}: no button named ${s.submit}`);
    }
  }
  assert.deepEqual(problems, []);
  // The resolver itself: the shop's and the portal's sign-in names come from constants.
  assert.ok(byTarget.get("shop")?.has("customer") && byTarget.get("portal")?.has("secret"));
});

test("a victim step without a field is a ContentError", () => {
  refused(() => parseVariant(lesson(FOUR), "x.md"), /guide-1-field: a victim step must name the field it types into/);
});
