import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CAPTION_MAX, FILL_MAX, FIX_POINT_MAX, FIX_POINTS_MAX, TITLE_MAX, WHY_MAX, attackSteps, copyFigure, fixSlide, shortCaption, splitNarration, whyFromProse } from "../../presenter/src/content/guide.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { ContentError, demoStep, parseVariant } from "../../presenter/src/content/parse.ts";
import type { Variant } from "../../presenter/src/content/parse.ts";
import { renderMarkdown } from "../../presenter/src/content/render.ts";
import { VARS } from "../helpers/presenter.ts";

const CONTENT_DIR = fileURLToPath(new URL("../../content", import.meta.url));

const lesson = (demo: string, extra = "", modes = "vulnerable, naive, fixed", target = "portal") =>
  `---\nid: x\ncategory: A01\nvulnerability: v\ntitle: t\ntarget: ${target}\nentry: login\nmodes: ${modes}\ncwe: CWE-1\nseverity: 3\nseverity_reason: r\nsummary-vulnerability: v\nsummary-exploit: e\nsummary-fix: f\ncheatsheet: https://example.org\nsource: portal/src/variants/x\n${extra}---\n## What\n\n## Demo\n\n${demo}\n\n## Why\n\n## Fix\n\n## Recap\n\n[CWE-1](https://cwe.mitre.org/data/definitions/1.html)\n`;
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

test("a victim-mail fence is a guide step that opens the mailbox, and the sign-in after it types into the mail page", () => {
  const demo = ["Open Anna's mailbox:", fence("victim-mail", "anna.berg@nordvik.example"), fence("victim", "lingon-sylt-12")].join("\n\n"); // secret-scan:allow
  const v = parseVariant(lesson(demo, "guide-2-field: secret\nguide-2-submit: default\n"), "x.md");
  assert.deepEqual(v.guide.map((s) => [s.n, s.where, s.text]), [[1, "victim-mail", "anna.berg@nordvik.example"], [2, "victim", "lingon-sylt-12"]]); // secret-scan:allow
  assert.equal(v.guide[0]!.caption, "Open Anna's mailbox:");
  const bare = parseVariant(lesson(fence("victim-mail", "anna.berg@nordvik.example")), "x.md");
  assert.equal(bare.guide[0]!.caption, "Open this mailbox in the Victim pane.");
  // Its field names are the mail pages' own (the field check below counts them for every lesson).
  const mail = controlNames(sourceFiles([join(ROOT, "mail/src")]), new Map());
  assert.ok(mail.has("address") && mail.has("secret"));
});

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

test("a diagram in the Demo is no guide step, no caption and no why", () => {
  const img = "![The path to Nordvik Ops](/img/diagrams/a10-ssrf-link-preview.svg)";
  const v = parseVariant(lesson(["Para A.", img, fence("victim-link", "a"), img, fence("victim-link", "b"), img].join("\n\n")), "x.md");
  assert.equal(v.guide.length, 2);
  assert.deepEqual(v.guide.map((s) => [s.caption, s.captionFrom]), [["Para A.", "prose"], ["Open this link in the Victim pane.", "default"]]);
  assert.ok(v.guide.every((s) => !s.why.includes("Nordvik Ops")), JSON.stringify(v.guide.map((s) => s.why)));
  // The image's paragraph keeps its place in the rendered Demo; the figures are the two fences.
  const html = renderMarkdown(demoStep(v).markdown).__html;
  assert.equal(html.match(/<figure class="cmd"/g)?.length, 2);
  assert.equal(html.match(/<img class="lesson-diagram"/g)?.length, 3);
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

test("narration: the caption's first sentence is the title, the next ones are the lead", () => {
  assert.deepEqual(splitNarration("Sign in as Erik. The form sends the name as typed. Nothing is escaped. More.", null, "prose"), {
    title: "Sign in as Erik.",
    lead: "The form sends the name as typed. Nothing is escaped.",
  });
  // A dot inside code doesn't end a sentence when a long caption is cut to its trailing sentences either.
  const code = `The page runs window.addEventListener in a handler ${"and more ".repeat(25)}there. Open the link:`;
  assert.equal(shortCaption(code), "Open the link:");
  // A dot inside a word or an address doesn't end a sentence.
  assert.deepEqual(splitNarration("Open travel-policy.txt on 10.68.0.13. It is public.", null, "prose"), { title: "Open travel-policy.txt on 10.68.0.13.", lead: "It is public." });
});

test("a front-matter caption keeps the prose as its lead", () => {
  assert.deepEqual(splitNarration("Steal the cookie", "First. Second. Third.", "front-matter"), { title: "Steal the cookie", lead: "Second. Third." });
});

test("no more text, no lead", () => {
  assert.equal(splitNarration("Open the travel policy:", null, "prose").lead, "");
  assert.equal(splitNarration("Steal the cookie", null, "front-matter").lead, "");
  assert.equal(splitNarration("Type this into the Victim pane.", null, "default").lead, "");
  const long = splitNarration(`${"word ".repeat(40)}end.`, null, "prose");
  assert.ok(long.title.length <= 120 && long.title.endsWith("…"));
});

test("every lesson's steps carry a title of at most 120, a lead of at most 240 and a why of at most 300 characters", async () => {
  for (const v of (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants)) {
    for (const s of v.guide) {
      assert.ok(s.title.length > 0 && s.title.length <= 120, `${v.meta.id} step ${s.n} title`);
      assert.ok(s.lead.length <= 240, `${v.meta.id} step ${s.n} lead`);
      assert.ok(s.why.length <= WHY_MAX, `${v.meta.id} step ${s.n} why`);
    }
  }
});

test("guide-<n>-why: the step's why, as written (inline code kept in backticks)", () => {
  const v = parseVariant(lesson(FOUR, F1 + "guide-1-why: The quote closes the `name` string.\nguide-4-why: Erik is signed in.\n"), "x.md");
  assert.equal(v.guide[0]!.why, "The quote closes the `name` string.");
  assert.equal(v.guide[3]!.why, "Erik is signed in.");
});

test("guide-<n>-why: empty, past the Demo, too long or malformed is a ContentError", () => {
  refused(() => parseVariant(lesson(FOUR, F1 + "guide-1-why: \n"), "x.md"), /guide-1-why is empty/);
  refused(() => parseVariant(lesson(FOUR, F1 + "guide-5-why: More.\n"), "x.md"), /guide-5 names a step the Demo doesn't have/);
  refused(() => parseVariant(lesson(FOUR, F1 + `guide-1-why: ${"x".repeat(WHY_MAX + 1)}\n`), "x.md"), /guide-1-why is longer than 300 characters/);
  assert.equal(parseVariant(lesson(FOUR, F1 + `guide-1-why: ${"x".repeat(WHY_MAX)}\n`), "x.md").guide[0]!.why.length, WHY_MAX);
  refused(() => parseVariant(lesson(FOUR, F1 + "guide-1-whys: More.\n"), "x.md"), /unknown front matter key "guide-1-whys"/);
  refused(() => parseVariant(lesson(FOUR, F1 + "guide-0-why: More.\n"), "x.md"), /guide steps count from 1/);
});

test("without guide-<n>-why: the first sentence or two of the paragraph right after the fence", () => {
  const demo = [
    "**1. Vulnerable.** Sign in:",
    fence("victim", "admin' -- -"),
    "The quote closes the `username` string. The `--` comments out the rest. A third sentence. Then sign in:",
    fence("victim", "x"),
    "Then open the back office:",
    fence("victim-link", "admin"),
    fence("victim-link", "orders"),
    "**2. Naive fix.** This paragraph starts the next section.",
    fence("victim-link", "admin"),
  ].join("\n\n");
  const v = parseVariant(lesson(demo, F1 + "guide-2-field: secret\n"), "x.md");
  assert.deepEqual(v.guide.map((s) => s.why), [
    "The quote closes the `username` string. The `--` comments out the rest.",
    // The paragraph after it only leads in to the next fence.
    "",
    // A fence right after: nothing.
    "",
    // The next section's opening is not this step's why.
    "",
    "",
  ]);
});

test("the fallback why: lead-ins stop it, and a long one is cut on a word to the bound", () => {
  assert.equal(whyFromProse("`303 -> …/admin`: the shop redirects you to its back office. Now use the session to open it:"), "`303 -> …/admin`: the shop redirects you to its back office.");
  assert.equal(whyFromProse("Open it:"), "");
  const long = whyFromProse(`${"word ".repeat(80)}end.`);
  assert.ok(long.length <= WHY_MAX && long.endsWith("…"), long);
  // Two sentences that don't fit together: the first alone.
  const a = `${"a".repeat(200)}.`;
  assert.equal(whyFromProse(`${a} ${"b".repeat(200)}.`), a);
});

test("the fallback why skips what the room sees next and short leftovers", () => {
  for (const start of ["Now", "Then", "The page", "The trace"]) {
    assert.equal(whyFromProse(`${start} shows the admin's row in the table, with the hash beside it.`), "", start);
  }
  // A word that only starts with one of them still counts.
  assert.equal(whyFromProse("Thence the query returns the admin's row, so the shop signs you in."), "Thence the query returns the admin's row, so the shop signs you in.");
  // Under 40 characters: nothing.
  assert.equal(whyFromProse("You're in the back office again."), "");
});

test("a lesson that writes any guide-<n>-why gets no fallback for the steps it leaves out", () => {
  const demo = ["Sign in:", fence("victim", "admin' -- -"), fence("victim-link", "admin"), "The quote closed the username string, so the password was never checked at all."].join("\n\n");
  const own = parseVariant(lesson(demo, F1 + "guide-1-why: The quote closes the string.\n"), "x.md");
  assert.deepEqual(own.guide.map((g) => g.why), ["The quote closes the string.", ""]);
  const none = parseVariant(lesson(demo, F1), "x.md");
  assert.equal(none.guide[1]!.why, "The quote closed the username string, so the password was never checked at all.");
});

test("sqli-auth-bypass: the naive why names both blocked strings", async () => {
  const v = (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants).find((x) => x.meta.id === "sqli-auth-bypass")!;
  assert.match(v.guide[4]!.why, /`--` and ` OR `/);
});

test("every A03 SQL injection lesson writes guide-<n>-why for every step", async () => {
  const sqli = (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants).filter((v) => v.meta.id.startsWith("sqli-"));
  assert.ok(sqli.length >= 6);
  for (const v of sqli) {
    for (const s of v.guide) assert.ok(v.meta.guide?.[s.n]?.why !== undefined, `${v.meta.id} step ${s.n} has no guide-${s.n}-why`);
  }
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

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Every .ts, .php and .html file under the paths (a file or a folder). */
function sourceFiles(paths: string[]): string[] {
  const files: string[] = [];
  const walk = (p: string) => {
    if (!existsSync(p)) return;
    if (!statSync(p).isDirectory()) {
      if (/\.(ts|php|html)$/.test(p)) files.push(p);
      return;
    }
    for (const e of readdirSync(p)) walk(join(p, e));
  };
  for (const p of paths) walk(p);
  return files;
}

/** The files a variant's own files import or require, one level (relative paths only). */
function importsOf(files: string[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/\bfrom\s+"(\.{1,2}\/[^"]+\.ts)"/g)) out.add(resolve(dirname(f), m[1]!));
    for (const m of text.matchAll(/(?:require|include)(?:_once)?\s*\(?\s*__DIR__\s*\.\s*'([^']+\.php)'/g)) out.add(resolve(dirname(f), `.${m[1]!.startsWith("/") ? "" : "/"}${m[1]!}`));
  }
  return [...out].filter((p) => existsSync(p));
}

/**
 * The shared page modules each target renders a lesson's pages with (its sign-in and the storefront
 * or app pages), beside the variant's own folder and its imports. The A10 lessons' variants live in
 * the fetcher; their pages are the portal's. A08 dependency-confusion's live in the build server, its page on the intranet.
 */
const SHARED: Record<string, string[]> = {
  shop: ["targets/shop/src/views.ts", "targets/shop/src/storefront.ts", "targets/shop/src/account.ts"],
  portal: ["targets/portal/src/views.ts", "targets/portal/src/account.ts"],
  intranet: ["targets/intranet/src/layout.php", "targets/intranet/src/sso.php"],
  fetcher: ["targets/portal/src/ssrf"],
  // A08 dependency-confusion's recipes live in the build server; its page is the intranet's Deploy page.
  builder: ["targets/intranet/src/variants/dependency-confusion"],
};

/** FIELD_* constants of a target, wherever they are defined (a constant isn't a field). */
function fieldConstants(target: string): Map<string, string> {
  const constants = new Map<string, string>();
  for (const f of sourceFiles([join(ROOT, "targets", target, "src")])) {
    for (const m of readFileSync(f, "utf8").matchAll(/\b(FIELD_[A-Z_]+)\s*=\s*"([A-Za-z][\w-]*)"/g)) constants.set(m[1]!, m[2]!);
  }
  return constants;
}

/** The form control names in the files, FIELD_* resolved; a <meta name> is not a control. */
function controlNames(files: string[], constants: Map<string, string>): Set<string> {
  const names = new Set<string>();
  for (const t of files.map((f) => readFileSync(f, "utf8"))) {
    const inMeta = (at: number) => t.slice(t.lastIndexOf("<", at), t.lastIndexOf("<", at) + 5).toLowerCase() === "<meta";
    for (const m of t.matchAll(/name=\\?["']([A-Za-z][\w-]*)\\?["']/g)) if (!inMeta(m.index)) names.add(m[1]!);
    for (const m of t.matchAll(/name="\$\{(FIELD_[A-Z_]+)\}"/g)) if (constants.has(m[1]!)) names.add(constants.get(m[1]!)!);
  }
  return names;
}

/** The control names a lesson's pages can have: its variant's folder, that folder's imports, its target's shared page modules. */
function lessonNames(v: Variant): Set<string> {
  const own = sourceFiles([join(ROOT, "targets", v.meta.source)]);
  const system = v.meta.source.split("/")[0]!;
  const files = [...own, ...importsOf(own), ...sourceFiles((SHARED[system] ?? []).map((p) => join(ROOT, p))), ...sourceFiles((SHARED[v.meta.target] ?? []).map((p) => join(ROOT, p)))];
  return controlNames(files, new Map([...fieldConstants(system), ...fieldConstants(v.meta.target)]));
}

test("every named field exists in that lesson's own pages (or the attacker's pages) as a form control", async () => {
  // The attacker's pages and Fjordpost Mail's (a victim-mail fence opens it from any lesson).
  const attacker = controlNames(sourceFiles([join(ROOT, "attacker/pages"), join(ROOT, "mail/src")]), new Map());
  const variants = (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants);
  const problems: string[] = [];
  const byId = new Map<string, Set<string>>();
  for (const v of variants) {
    const names = lessonNames(v);
    byId.set(v.meta.id, names);
    for (const s of v.guide) {
      if (s.field !== undefined && !names.has(s.field) && !attacker.has(s.field)) problems.push(`${v.meta.id} step ${s.n}: no control named ${s.field}`);
      if (s.submit !== undefined && s.submit !== "default" && !names.has(s.submit) && !attacker.has(s.submit)) problems.push(`${v.meta.id} step ${s.n}: no button named ${s.submit}`);
    }
  }
  assert.deepEqual(problems, []);
  // The resolver itself: the sign-in names come from constants; a meta tag's name is no control; and
  // a field of another variant's folder doesn't count (cmdi-append's host is in its own network.php).
  assert.ok(byId.get("sqli-auth-bypass")?.has("customer") && byId.get("idor-invoice-id")?.has("secret"));
  assert.ok(![...byId.values()].some((n) => n.has("viewport")));
  assert.ok(byId.get("cmdi-append")?.has("host") && !byId.get("cmdi-blind")?.has("host"));
});

test("a victim step without a field is a ContentError", () => {
  refused(() => parseVariant(lesson(FOUR), "x.md"), /guide-1-field: a victim step must name the field it types into/);
});

// ---- copy: the Demo fence C copies and the browser tests use as the payload -----------------------

test("copy: <n> names the Demo's payload fence; it must be a victim step that exists", () => {
  const demo = [fence("victim", "anna.berg"), fence("victim", "{\"$ne\": null}"), fence("victim-link", "x")].join("\n\n");
  const keys = "guide-1-field: member\nguide-2-field: code\n";
  assert.equal(copyFigure(parseVariant(lesson(demo, keys), "x.md")), 0, "default: the first victim fence");
  assert.equal(copyFigure(parseVariant(lesson(demo, keys + "copy: 2\n"), "x.md")), 1);
  assert.equal(copyFigure(parseVariant(lesson(fence("victim-link", "x")), "x.md")), undefined, "no victim fence, no payload");
  refused(() => parseVariant(lesson(demo, keys + "copy: 3\n"), "x.md"), /copy: step 3 is a victim-link, not a victim step/);
  refused(() => parseVariant(lesson(demo, keys + "copy: 4\n"), "x.md"), /copy names a step the Demo doesn't have \(it has 3\)/);
  for (const bad of ["0", "x", "1.5", "-1", "01"]) refused(() => parseVariant(lesson(demo, keys + `copy: ${bad}\n`), "x.md"), /copy must be a step number from 1/, bad);
});

/** Fields a sign-in or an identity goes into: a plain value typed there is a name or a password, not a payload. */
const SIGN_IN_FIELDS = new Set(["customer", "secret", "staff", "password", "member", "code", "nickname", "to", "email", "address", "name", "account", "editor"]);
const PLAIN = /^[\w.@! -]+$/;

test("R19: the A05 sign-in labels (Fjordprint's Account, the handbook's Editor) count as sign-in fields", () => {
  for (const field of ["account", "editor", "customer", "secret"]) assert.ok(SIGN_IN_FIELDS.has(field), field);
});

test("every lesson's copy fence is a payload, not a bare sign-in value, when the Demo has a payload", async () => {
  const variants = (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants);
  // The seeded names and passwords the lessons type: plain values typed into a sign-in field.
  const signIns = new Set(variants.flatMap((v) => v.guide.filter((s) => s.where === "victim" && SIGN_IN_FIELDS.has(s.field ?? "") && PLAIN.test(s.text)).map((s) => s.text)));
  assert.ok(signIns.has("anna.berg") && signIns.has("Mallory") && signIns.has("Anna"));
  const problems: string[] = [];
  for (const v of variants) {
    const victims = v.guide.filter((s) => s.where === "victim");
    if (!victims.some((s) => !signIns.has(s.text))) continue; // only sign-ins to type: no payload to copy
    const i = copyFigure(v);
    const text = i === undefined ? undefined : v.guide[i]!.text;
    if (text === undefined || signIns.has(text)) problems.push(`${v.meta.id}: C copies ${JSON.stringify(text)}`);
  }
  assert.deepEqual(problems, []);
});

// ---- the stage: one attack, then the fix --------------------------------------------------------

test("the stage's attack is the Demo's Vulnerable steps, in order; the guide keys still count every fence", () => {
  const v = parseVariant(lesson(FOUR, F1), "x.md");
  assert.deepEqual(attackSteps(v).map((s) => [s.n, s.figure, s.mode]), [[1, 0, "vulnerable"], [2, 1, "vulnerable"]]);
  // A labelled part that stays in Vulnerable mode is part of the attack.
  const same = parseVariant(lesson(["**1. Vulnerable.** A.", fence("victim-link", "a"), "**2. The same attack from the attacker box.** B.", fence("attacker-terminal", "id")].join("\n\n")), "x.md");
  assert.equal(attackSteps(same).length, 2);
});

test("every lesson's attack is the leading run of its Demo, so step n of the stage is the deck's n-th figure", async () => {
  const variants = (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants).filter((v) => v.guide.length > 0);
  const problems: string[] = [];
  for (const v of variants) {
    const attack = attackSteps(v);
    if (attack.length === 0) problems.push(`${v.meta.id}: no Vulnerable step`);
    if (!attack.every((s, i) => s.figure === i)) problems.push(`${v.meta.id}: the attack isn't the Demo's first fences`);
    if (v.guide.slice(attack.length).some((s) => s.mode === "vulnerable")) problems.push(`${v.meta.id}: a Vulnerable step after the attack`);
  }
  assert.deepEqual(problems, []);
});

const withFix = (fix: string) => parseVariant(lesson(fence("victim-link", "a")).replace("## Fix\n\n", `## Fix\n\n${fix}\n\n`), "x.md");

test("the fix slide: the Fix step's lead as title and lead, its bullets, inline code kept; code fences and the naive part left out", () => {
  const fix = withFix(
    [
      "Keep the `SQL` text constant. Send the values separately, as **bound parameters**:",
      "```ts\nconst SQL = \"?\";\n```",
      "- **The exact Origin.** `checkOrigin` requires it;",
      "- a token, compared in constant time.",
      "**Why the naive fix failed.** It rejects `--`:",
      "- three comment styles;",
      "The diff below is the real change between the vulnerable and the fixed code:",
    ].join("\n\n"),
  );
  assert.deepEqual(fixSlide(fix), {
    title: "Keep the `SQL` text constant.",
    lead: "Send the values separately, as bound parameters.",
    points: ["The exact Origin. `checkOrigin` requires it", "a token, compared in constant time."],
  });
});

test("the fix slide: a bounded title, lead and points; a Fix step with no text gets a plain title", () => {
  const long = "word ".repeat(80).trim();
  const fix = fixSlide(withFix(`${long}. Second sentence.\n\n- ${long}. More.\n- b`));
  assert.ok(fix.title.length <= TITLE_MAX && fix.title.endsWith("…"));
  assert.equal(fix.lead, "Second sentence.");
  assert.ok(fix.points[0]!.length <= FIX_POINT_MAX && fix.points[0]!.endsWith("…"));
  assert.deepEqual(fixSlide(withFix("")), { title: "The real change, from vulnerable to fixed.", lead: "", points: [] });
  // At most FIX_POINTS_MAX points: a slide is a summary, the Fix step on the lesson page has them all.
  assert.equal(fixSlide(withFix(`Lead.\n\n${Array.from({ length: 7 }, (_, i) => `- point ${i}`).join("\n")}`)).points.length, FIX_POINTS_MAX);
  // A sentence never ends inside a code span.
  const code = fixSlide(withFix(`Lead.\n\n- Why not \`escapeshellarg\`? \`'ping -c 2 ' . $host\` ${"is still a string ".repeat(8).trim()}. More text here.`)).points[0]!;
  assert.ok(code.startsWith("Why not `escapeshellarg`?") && !code.endsWith("' ."), code);
  // A lead that is only a lead-in to code ends as a sentence.
  assert.deepEqual(fixSlide(withFix("Use parameters:\n\n```ts\nx\n```")), { title: "Use parameters.", lead: "", points: [] });
});

// ---- guide-<n>-highlight: the text the room should notice after a step --------------------------

/** A Vulnerable part with a victim, a terminal, a bot and a link step, then a Naive step. */
const MARKS = [
  "**1. Vulnerable.** Search for the version.",
  fence("victim", "x' UNION SELECT @@version -- -"),
  "Then from the attacker box:",
  fence("attacker-terminal", "curl -s http://10.68.0.11:8081/x"),
  "Have Erik follow the link.",
  fence("victim-bot", "erik-follows-portal-link login?next=/x"),
  "Open the loot:",
  fence("victim-link", "loot"),
  "**2. Naive fix.** The filter.",
  fence("victim-link", "search?q=x"),
].join("\n\n");

test("guide-<n>-highlight: parsed onto its step, as written; a step without one has none", () => {
  const v = parseVariant(lesson(MARKS, `${F1}guide-1-highlight: 8.4.\nguide-2-highlight: root:x:0:0\nguide-4-highlight: <img src=x onerror=alert(1)>\n`), "x.md");
  assert.equal(v.guide[0]!.highlight, "8.4.");
  assert.equal(v.guide[1]!.highlight, "root:x:0:0");
  assert.equal(v.guide[3]!.highlight, "<img src=x onerror=alert(1)>");
  assert.equal(v.guide[2]!.highlight, undefined);
  assert.ok(!("highlight" in v.guide[4]!));
});

test("guide-<n>-highlight: outside the stage's attack, on a victim-bot step, too long or empty is a ContentError", () => {
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-5-highlight: q=x\n`), "x.md"), /guide-5-highlight: step 5 is not part of the stage's attack/);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-3-highlight: Done\n`), "x.md"), /guide-3-highlight: step 3 is a victim-bot step/);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-1-highlight: ${"x".repeat(121)}\n`), "x.md"), /guide-1-highlight is longer than 120 characters/);
  assert.equal(parseVariant(lesson(MARKS, `${F1}guide-1-highlight: ${"x".repeat(120)}\n`), "x.md").guide[0]!.highlight!.length, 120);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-2-highlight: ${"x".repeat(61)}\n`), "x.md"), /guide-2-highlight on a terminal step is longer than 60 characters/);
  assert.equal(parseVariant(lesson(MARKS, `${F1}guide-2-highlight: ${"x".repeat(60)}\n`), "x.md").guide[1]!.highlight!.length, 60);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-1-highlight:\n`), "x.md"), /guide-1-highlight is empty/);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-9-highlight: x\n`), "x.md"), /guide-9 names a step the Demo doesn't have/);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-1-highlights: x\n`), "x.md"), /unknown front matter key "guide-1-highlights"/);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-1-highlight: a\u0007b\n`), "x.md"), /guide-1-highlight has a control character/);
});

// ---- guide-<n>-wait: a slow step's answer (a page that takes a model's generation to answer) --------

test("guide-<n>-wait: whole seconds 1 to 60 on any step kind, parsed onto its step; a step without one has none", () => {
  const v = parseVariant(lesson(MARKS, `${F1}guide-1-wait: 30\nguide-2-wait: 1\nguide-3-wait: 60\nguide-5-wait: 45\n`), "x.md");
  assert.equal(v.guide[0]!.wait, 30);
  assert.equal(v.guide[1]!.wait, 1);
  assert.equal(v.guide[2]!.wait, 60);
  assert.equal(v.guide[4]!.wait, 45, "a step past the stage's attack may have one too");
  assert.ok(!("wait" in v.guide[3]!));
});

test("guide-<n>-wait: anything but an integer 1 to 60 is a ContentError", () => {
  for (const bad of ["0", "61", "100", "-5", "1.5", "05", "20s", "x", " 20x"]) {
    refused(() => parseVariant(lesson(MARKS, `${F1}guide-1-wait: ${bad}\n`), "x.md"), /guide-1-wait must be a whole number of seconds from 1 to 60/, bad);
  }
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-1-wait:\n`), "x.md"), /guide-1-wait is empty/);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-9-wait: 20\n`), "x.md"), /guide-9 names a step the Demo doesn't have/);
  refused(() => parseVariant(lesson(MARKS, `${F1}guide-1-waits: 20\n`), "x.md"), /unknown front matter key "guide-1-waits"/);
});

test("sqli-union-enumeration marks the database version its UNION shows (step 3)", async () => {
  const v = (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants).find((x) => x.meta.id === "sqli-union-enumeration")!;
  assert.equal(v.guide[2]!.highlight, "8.4.");
  assert.equal(v.guide[2]!.mode, "vulnerable");
});
