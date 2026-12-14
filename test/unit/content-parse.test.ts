import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseVariant, ContentError, NOTES_PAGE_MAX } from "../../presenter/src/content/parse.ts";
import { OWASP_TOP10_2021_CATEGORIES as CATEGORIES } from "../../presenter/src/catalog/owasp-top10-2021.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { FIXTURE_LABS, VARS } from "../helpers/presenter.ts";
import { ATTACKER_PAGES } from "../../packages/trace/src/attacker-pages.ts";
import { MAILBOX_ADDRESSES } from "../../packages/trace/src/mailboxes.ts";

const fx = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));
const good = fx("content/A03/sql-injection/auth-bypass.md");

test("CATEGORIES lists the ten 2021 categories in order", () => {
  assert.deepEqual(CATEGORIES.map((c) => c.id), ["A01", "A02", "A03", "A04", "A05", "A06", "A07", "A08", "A09", "A10"]);
  assert.deepEqual(CATEGORIES.map((c) => c.name), [
    "Broken Access Control", "Cryptographic Failures", "Injection", "Insecure Design",
    "Security Misconfiguration", "Vulnerable and Outdated Components",
    "Identification and Authentication Failures", "Software and Data Integrity Failures",
    "Security Logging and Monitoring Failures", "Server-Side Request Forgery",
  ]);
  for (const c of CATEGORIES) {
    assert.ok(c.infoUrl.startsWith("https://owasp.org/Top10/"));
    assert.ok(c.summary.length > 10);
    assert.equal(c.icon, c.id.toLowerCase());
  }
  assert.equal(CATEGORIES[9]!.infoUrl, "https://owasp.org/Top10/A10_2021-Server-Side_Request_Forgery_%28SSRF%29/");
  assert.equal(CATEGORIES[0]!.infoUrl, "https://owasp.org/Top10/A01_2021-Broken_Access_Control/");
});

test("parseVariant reads the fixture", () => {
  const v = parseVariant(readFileSync(good, "utf8"), good);
  assert.equal(v.meta.id, "sqli-auth-bypass");
  assert.deepEqual(v.meta.modes, ["vulnerable", "naive", "fixed"]);
  assert.equal(v.steps.length, 5);
  assert.deepEqual(v.steps.map((s) => s.name), ["What", "Demo", "Why", "Fix", "Recap"]);
  assert.deepEqual(v.steps[1]!.commands, [
    { where: "victim", text: "admin' --" },
    { where: "attacker-terminal", text: `curl -s -d "user=admin'--&pass=x" http://shop/login` },
  ]);
});

test("each bad fixture throws ContentError naming the file, for its own reason", () => {
  // Matched against e.reason, not e.message: the message starts with the file's name, which a loose pattern would match.
  const reasons: Record<string, RegExp> = {
    "missing-key": /cwe/, "unknown-category": /category/,
    "out-of-order": /^steps out of order: expected "## Why" at position 3, found "## Fix"$/,
    "four-steps": /^expected five steps \(What, Demo, Why, Fix, Recap\), found 4$/, "bad-mode": /^unknown mode "bogus"$/,
    "bad-id": /^id "Bad_ID" must match/, "no-fixed-mode": /modes must include "vulnerable" and "fixed"/,
    // A lesson with its recap summaries must link its own CWE in the Recap: the recap slide shows that link's text.
    "summary-no-cwe": /Recap has no link to CWE-89/,
  };
  const files = readdirSync(fx("bad")).filter((f) => f.endsWith(".md"));
  assert.equal(files.length, Object.keys(reasons).length);
  for (const f of files) {
    const p = fx(`bad/${f}`);
    assert.throws(() => parseVariant(readFileSync(p, "utf8"), p), (e: unknown) => {
      assert.ok(e instanceof ContentError);
      assert.ok(e.message.includes(f), `${f}: ${e.message}`);
      assert.match(e.reason, reasons[f.replace(/\.md$/, "")]!, f);
      return true;
    });
  }
});

test("loadCatalog returns all ten categories; only A03 is live", async () => {
  const cat = await loadCatalog(fx("content"), VARS, FIXTURE_LABS);
  assert.equal(cat.length, 10);
  const a03 = cat.find((c) => c.id === "A03")!;
  assert.equal(a03.live, true);
  assert.equal(a03.variants.length, 1);
  assert.deepEqual(cat.filter((c) => c.live).map((c) => c.id), ["A03"]);
});

const lesson = (modes: string, body: string, extra = "") =>
  `---\nid: x\ncategory: A03\nvulnerability: v\ntitle: t\ntarget: shop\nentry: /login\nmodes: ${modes}\ncwe: CWE-89\nseverity: 3\nseverity_reason: One other customer's data\nsummary-vulnerability: v\nsummary-exploit: e\nsummary-fix: f\ncheatsheet: https://example.org\nsource: shop/src/variants/x\n${extra}---\n${body}\n\n[CWE-89](https://cwe.mitre.org/data/definitions/89.html)\n`;
/** Every victim step names the field the guided presentation types into (presenter/src/content/guide.ts). */
const F1 = "guide-1-field: customer\n";
const FIVE = "## What\n\n## Demo\n\n## Why\n\n## Fix\n\n## Recap\n";

test("an image must be a self-hosted diagram that exists, with alt text", () => {
  const withImage = (md: string) => lesson("vulnerable, fixed", FIVE.replace("## What\n", `## What\n\n${md}\n`));
  const ok = parseVariant(withImage("![The path to Nordvik Ops](/img/diagrams/a10-ssrf-link-preview.svg)"), "i.md");
  assert.match(ok.steps[0]!.markdown, /a10-ssrf-link-preview\.svg/);
  const cases: [string, RegExp][] = [
    ["![x](http://example.org/a.svg)", /image "http:\/\/example\.org\/a\.svg" .*\/img\/diagrams\//],
    ["![x](/img/x.svg)", /image "\/img\/x\.svg"/],
    ["![x](/img/diagrams/../x.svg)", /image "\/img\/diagrams\/\.\.\/x\.svg"/],
    ["![x](/img/diagrams/a10-ssrf-link-preview.png)", /image "\/img\/diagrams\/a10-ssrf-link-preview\.png"/],
    ["![x](/img/diagrams/no-such-diagram.svg)", /image "\/img\/diagrams\/no-such-diagram\.svg" does not exist/],
    ["![](/img/diagrams/a10-ssrf-link-preview.svg)", /image "\/img\/diagrams\/a10-ssrf-link-preview\.svg" needs alt text/],
    ["![ ](/img/diagrams/a10-ssrf-link-preview.svg)", /needs alt text/],
    ["See [![x](http://example.org/a.svg)](/x).", /image "http:\/\/example\.org\/a\.svg"/],
    ["- ![x](/img/x.svg)", /image "\/img\/x\.svg"/],
  ];
  for (const [md, re] of cases) {
    assert.throws(() => parseVariant(withImage(md), "i.md"), (e: unknown) => e instanceof ContentError && e.file === "i.md" && re.test(e.reason), md);
  }
});

// CR6: the app opens on vulnerable and the Fix step diffs vulnerable against fixed.
test("modes must include vulnerable and fixed", () => {
  for (const modes of ["vulnerable, naive", "naive, fixed", "vulnerable", "fixed"]) {
    assert.throws(() => parseVariant(lesson(modes, FIVE), "m.md"), (e: unknown) => e instanceof ContentError && /modes must include "vulnerable" and "fixed"/.test(e.message), modes);
  }
  assert.deepEqual(parseVariant(lesson("vulnerable, fixed", FIVE), "m.md").meta.modes, ["vulnerable", "fixed"]);
});

test("severity is a required integer from 1 to 5, with a one-line reason", () => {
  const v = parseVariant(lesson("vulnerable, fixed", FIVE), "s.md");
  assert.equal(v.meta.severity, 3);
  assert.equal(v.meta.severityReason, "One other customer's data");
  const withSeverity = (value: string | null, reason: string | null = "Why") => {
    let s = lesson("vulnerable, fixed", FIVE).replace(/^severity: .*\n/m, "").replace(/^severity_reason: .*\n/m, "");
    const extra = `${value === null ? "" : `severity: ${value}\n`}${reason === null ? "" : `severity_reason: ${reason}\n`}`;
    s = s.replace("cwe: CWE-89\n", `cwe: CWE-89\n${extra}`);
    return () => parseVariant(s, "s.md");
  };
  const refused = (fn: () => unknown, re: RegExp, label: string) =>
    assert.throws(fn, (e: unknown) => e instanceof ContentError && re.test(e.message), label);
  refused(withSeverity(null), /missing front matter key "severity"/, "missing");
  for (const bad of ["0", "6", "2.5", "x", "-1", "05", "3 stars"]) refused(withSeverity(bad), /severity must be an integer from 1 to 5/, bad);
  refused(withSeverity("4", null), /missing front matter key "severity_reason"/, "no reason");
  for (const ok of ["1", "2", "3", "4", "5"]) assert.equal(withSeverity(ok)().meta.severity, Number(ok));
});

test("order is an optional integer", () => {
  const withOrder = (v: string) => lesson("vulnerable, fixed", FIVE).replace("cwe: CWE-89", `order: ${v}\ncwe: CWE-89`);
  assert.equal(parseVariant(withOrder("20"), "o.md").meta.order, 20);
  assert.equal(parseVariant(lesson("vulnerable, fixed", FIVE), "o.md").meta.order, undefined);
  assert.throws(() => parseVariant(withOrder("x"), "o.md"), (e: unknown) => e instanceof ContentError && /order must be an integer/.test(e.message));
});

// CR9: CommonMark fences may be indented by up to three spaces; the info string's first word is the
// command target, as in render.ts.
test("fences indented by up to three spaces hide ## lines and carry commands", () => {
  const body = [
    "## What",
    "   ```text",
    "## Not a step",
    "   ```",
    "## Demo",
    "  ```victim title=\"payload\"",
    "  admin' -- -",
    "  ```",
    " ~~~~ attacker-terminal",
    " id",
    " ~~~~",
    "    ```victim",
    "    not a fence: indented code",
    "    ```",
    "## Why",
    "## Fix",
    "## Recap",
  ].join("\n");
  const v = parseVariant(lesson("vulnerable, naive, fixed", body, F1), "f.md");
  assert.deepEqual(v.steps.map((s) => s.name), ["What", "Demo", "Why", "Fix", "Recap"]);
  assert.deepEqual(v.steps[1]!.commands, [
    { where: "victim", text: "admin' -- -" },
    { where: "attacker-terminal", text: "id" },
  ]);
});

// Send types one line into the terminal and refuses line breaks, so a two-line command would fail
// on stage. A multi-step attack is several fences.
test("an attacker-terminal command must be one line; other targets may span lines", () => {
  const demo = (fence: string) => ["## What", "## Demo", fence, "## Why", "## Fix", "## Recap"].join("\n");
  for (const fence of ["```attacker-terminal\nid\nwhoami\n```", "  ~~~ attacker-terminal title\n  id\n  whoami\n  ~~~"]) {
    assert.throws(
      () => parseVariant(lesson("vulnerable, fixed", demo(fence)), "t.md"),
      (e: unknown) => e instanceof ContentError && /attacker-terminal command must be a single line/.test(e.message) && e.message.includes("t.md"),
      fence,
    );
  }
  assert.equal(parseVariant(lesson("vulnerable, fixed", demo("```victim\na\nb\n```"), F1), "v.md").steps[1]!.commands[0]!.text, "a\nb");
});

test("an attacker-terminal command must pass Send's check: not empty, no control characters, not too long", () => {
  const demo = (text: string) => ["## What", "## Demo", "```attacker-terminal", text, "```", "## Why", "## Fix", "## Recap"].join("\n");
  for (const [text, why] of [["", /must not be empty/], ["id\u000cwhoami", /control characters/], ["a".repeat(4097), /at most 4096/]] as const) {
    assert.throws(
      () => parseVariant(lesson("vulnerable, fixed", demo(text)), "s.md"),
      (e: unknown) => e instanceof ContentError && /can't be sent/.test(e.message) && why.test(e.message),
      JSON.stringify(text.slice(0, 20)),
    );
  }
});

test("a fence closes only with the same character, at least as long, and nothing after it", () => {
  const body = ["## What", "## Demo", "```victim", "a", "~~~", "``", "b", "``` x", "```", "## Why", "## Fix", "## Recap"].join("\n");
  const v = parseVariant(lesson("vulnerable, fixed", body, F1), "g.md");
  assert.deepEqual(v.steps[1]!.commands, [{ where: "victim", text: "a\n~~~\n``\nb\n``` x" }]);
});

const demoWith = (fence: string) => ["## What", "## Demo", fence, "## Why", "## Fix", "## Recap"].join("\n");
// The demos here have at most one victim fence, always the first command.
const parseDemo = (fence: string, vars?: { collector: string }) => parseVariant(lesson("vulnerable, fixed", demoWith(fence), fence.includes("```victim\n") ? F1 : ""), "x.md", vars);
const contentError = (re: RegExp) => (e: unknown) => e instanceof ContentError && re.test(e.message) && e.message.includes("x.md");

test("victim-bot and victim-link fences are commands, checked when the lesson is parsed", () => {
  const v = parseDemo("```victim-bot\nerik-follows-link login?msg=hi\n```\n\n```victim-link\nlogin?msg=hi\n```");
  assert.deepEqual(v.steps[1]!.commands, [
    { where: "victim-bot", text: "erik-follows-link login?msg=hi" },
    { where: "victim-link", text: "login?msg=hi" },
  ]);
  assert.throws(() => parseDemo("```victim-bot\nbogus\n```"), contentError(/unknown victim action "bogus"/));
  assert.throws(() => parseDemo("```victim-bot\nadmin-reads-support login\n```"), contentError(/takes no path/));
});

test("a victim-link must be one relative line", () => {
  for (const text of ["//evil.example/x", "/login", "", "https://evil.example/", "javascript:alert", "login\nmore", "a".repeat(2049), " //evil.example/x", " /login", "\u0001//evil.example/x"]) {
    assert.throws(() => parseDemo("```victim-link\n" + text + "\n```"), contentError(/victim-link must be a relative path/), JSON.stringify(text.slice(0, 20)));
  }
  for (const text of ["login\tmore", "login\\x"]) assert.throws(() => parseDemo("```victim-link\n" + text + "\n```"), contentError(/victim-link must be a relative path/));
  assert.equal(parseDemo("```victim-link\nsearch?q=<img src=x>\n```").steps[1]!.commands[0]!.text, "search?q=<img src=x>");
  assert.equal(parseDemo("```victim-link\nlogin?next=http://x\n```").steps[1]!.commands[0]!.text, "login?next=http://x");
  // A colon after "#" is data, a scheme before it is still refused.
  assert.equal(parseDemo("```victim-link\nstores#city=<img src=x onerror=alert(1)>\n```").steps[1]!.commands[0]!.text, "stores#city=<img src=x onerror=alert(1)>");
  assert.equal(parseDemo("```victim-link\nstores#city=a: b\n```").steps[1]!.commands[0]!.text, "stores#city=a: b");
  assert.throws(() => parseDemo("```victim-link\njavascript:alert(1)#x\n```"), contentError(/victim-link must be a relative path/));
});

test("an attacker-web fence names one attacker page: csrf/<page> or phish/<page>", () => {
  for (const text of ["csrf/../x", "http://evil/csrf/x", "csrf/Refund", "csrf/", "loot/x", "csrf/refund?x=//evil", "csrf/refund/naive", " csrf/refund", "csrf/" + "a".repeat(41), "csrf/refund\nphish/portal"]) {
    assert.throws(() => parseDemo("```attacker-web\n" + text + "\n```"), contentError(/attacker-web must name one of the collector's pages/), JSON.stringify(text));
  }
  assert.deepEqual(parseDemo("```attacker-web\ncsrf/einvoice\n```").steps[1]!.commands, [{ where: "attacker-web", text: "csrf/einvoice" }]);
  assert.equal(parseDemo("```attacker-web\nphish/portal\n```").steps[1]!.commands[0]!.text, "phish/portal");
});

test("CR5: a victim-link that climbs out of the mode's folder is refused", () => {
  for (const text of ["../fixed/login", "%2e%2e/fixed/login", "%2E%2E/fixed/login", ".%2e/fixed/login", "a/../../fixed/login", "..", "login/../../x"]) {
    assert.throws(() => parseDemo("```victim-link\n" + text + "\n```"), contentError(/victim-link must be a relative path/), text);
  }
  // Staying under the mode is fine, even with a dot segment inside it.
  assert.equal(parseDemo("```victim-link\nadmin/../login?msg=x\n```").steps[1]!.commands[0]!.text, "admin/../login?msg=x");
  assert.equal(parseDemo("```victim-link\nsearch?q=../../x\n```").steps[1]!.commands[0]!.text, "search?q=../../x");
});

test("CR2: a victim-bot fence outside the Demo step is refused (Run acts on the Demo step only)", () => {
  const bot = "```victim-bot\nadmin-reads-support\n```";
  for (const [i, name] of ["What", "Why", "Fix", "Recap"].entries()) {
    const steps = ["## What", "## Demo", "## Why", "## Fix", "## Recap"].map((h) => (h === `## ${name}` ? `${h}\n\n${bot}` : h)).join("\n");
    assert.throws(() => parseVariant(lesson("vulnerable, fixed", steps), "x.md"), contentError(new RegExp(`victim-bot fences belong in the Demo step \\(step "${name}"\\)`)), `${name} ${i}`);
  }
  assert.equal(parseDemo(bot).steps[1]!.commands[0]!.where, "victim-bot");
});

test("CR4: a victim-bot fence the command list can't see the way Markdown does (in a list, a quote or HTML) is refused", () => {
  for (const md of ["- item\n\n  ```victim-bot\n  admin-reads-support\n  ```", "> ```victim-bot\n> admin-reads-support\n> ```", "<div>\n```victim-bot\nadmin-reads-support\n```\n</div>"]) {
    assert.throws(() => parseDemo(md), contentError(/victim-bot fence must stand on its own/), md);
  }
  // A top-level fence indented up to three spaces is fine.
  assert.equal(parseDemo("   ```victim-bot\n   admin-reads-support\n   ```").steps[1]!.commands[0]!.text, "admin-reads-support");
  assert.equal(parseDemo("Then:\n\n   ```victim-bot\n   admin-reads-support\n   ```").steps[1]!.commands[0]!.text, "admin-reads-support");
});

test("{{collector}} is replaced in prose and commands, and any other placeholder is an error", () => {
  const vars = { collector: "127.0.0.1:8091" };
  const v = parseDemo("Send it to {{collector}}.\n\n```attacker-terminal\ncurl http://{{collector}}/log.txt\n```", vars);
  assert.equal(v.steps[1]!.commands[0]!.text, "curl http://127.0.0.1:8091/log.txt");
  assert.ok(v.steps[1]!.markdown.includes("Send it to 127.0.0.1:8091."));
  assert.throws(() => parseDemo("```victim\n{{nope}}\n```", vars), contentError(/unknown placeholder \{\{nope\}\}/));
  assert.throws(() => parseDemo("Hello {{collector}}"), contentError(/unknown placeholder \{\{collector\}\}/));
});

test("\\{{ is a literal {{, in prose and in code fences, so a lesson can show a template payload", () => {
  const vars = { collector: "127.0.0.1:8091" };
  const v = parseDemo("Try \\{{7*7}} or \\{{collector}}.\n\n```victim\n\\{{7*7}}\n```\n\n```attacker-terminal\ncurl -d 'q=\\{{7*7}}' http://{{collector}}/\n```", vars);
  assert.equal(v.steps[1]!.commands[0]!.text, "{{7*7}}");
  assert.equal(v.steps[1]!.commands[1]!.text, "curl -d 'q={{7*7}}' http://127.0.0.1:8091/");
  assert.ok(v.steps[1]!.markdown.includes("Try {{7*7}} or {{collector}}."));
  // Without vars too: an escaped placeholder is never a missing one.
  assert.equal(parseDemo("```victim\n\\{{x}}\n```").steps[1]!.commands[0]!.text, "{{x}}");
});

const onTarget = (target: string, fence: string) => parseVariant(lesson("vulnerable, fixed", demoWith(fence)).replace("target: shop", `target: ${target}`), "x.md");

test("CR3: a victim-bot fence must act on the lesson's own target", () => {
  for (const [target, bot] of [
    ["shop", "erik-opens-attacker-page csrf/refund"],
    ["shop", "erik-follows-portal-link login?next=invoices"],
    ["portal", "admin-reads-support"],
    ["portal", "erik-follows-link login?msg=hi"],
    ["intranet", "admin-reads-support"],
  ] as const) {
    const re = /victim action "[a-z-]+" acts on the (shop|portal), not on this lesson's target "(shop|portal|intranet)"/;
    assert.throws(() => onTarget(target, "```victim-bot\n" + bot + "\n```"), contentError(re), `${target}: ${bot}`);
  }
  assert.equal(onTarget("portal", "```victim-bot\nerik-opens-attacker-page csrf/refund\n```").steps[1]!.commands[0]!.text, "erik-opens-attacker-page csrf/refund");
  assert.equal(onTarget("shop", "```victim-bot\nadmin-reads-support\n```").steps[1]!.commands[0]!.text, "admin-reads-support");
});

test("CR4: attacker-web and the bot's attacker page name only pages the collector serves", () => {
  for (const text of ["csrf/nope", "phish/refunds", "csrf/portal", "phish/x"]) {
    assert.throws(() => parseDemo("```attacker-web\n" + text + "\n```"), contentError(/attacker-web must name one of the collector's pages/), text);
  }
  for (const page of ATTACKER_PAGES) assert.equal(parseDemo("```attacker-web\n" + page + "\n```").steps[1]!.commands[0]!.text, page);
  assert.throws(() => onTarget("portal", "```victim-bot\nerik-opens-attacker-page csrf/nope\n```"), contentError(/is not allowed for victim action/));
  assert.throws(() => onTarget("portal", "```victim-bot\nerik-opens-attacker-page phish/portal\n```"), contentError(/is not allowed for victim action/));
  for (const page of ATTACKER_PAGES.filter((p) => p.startsWith("csrf/"))) {
    assert.equal(onTarget("portal", "```victim-bot\nerik-opens-attacker-page " + page + "\n```").steps[1]!.commands[0]!.text, `erik-opens-attacker-page ${page}`);
  }
});

test("victim-mail takes exactly a mailbox address, one line, Demo step only", () => {
  for (const address of MAILBOX_ADDRESSES) {
    assert.deepEqual(parseDemo("```victim-mail\n" + address + "\n```").steps[1]!.commands, [{ where: "victim-mail", text: address }]);
  }
  for (const text of [
    "",
    "nobody@nordvik.example",
    "Anna.Berg@nordvik.example",
    " anna.berg@nordvik.example",
    "anna.berg@nordvik.example?x=1",
    "anna.berg@nordvik.example\nerik.lund@nordvik.example",
    "login?address=anna.berg@nordvik.example",
    "http://127.0.0.1:8092/login",
  ]) {
    assert.throws(() => parseDemo("```victim-mail\n" + text + "\n```"), contentError(/victim-mail must be one of the mailboxes/), JSON.stringify(text));
  }
  const fence = "```victim-mail\nanna.berg@nordvik.example\n```";
  for (const name of ["What", "Why", "Fix", "Recap"]) {
    const steps = ["## What", "## Demo", "## Why", "## Fix", "## Recap"].map((h) => (h === `## ${name}` ? `${h}\n\n${fence}` : h)).join("\n");
    assert.throws(() => parseVariant(lesson("vulnerable, fixed", steps), "x.md"), contentError(new RegExp(`victim-mail fences belong in the Demo step \\(step "${name}"\\)`)), name);
  }
  for (const md of ["- item\n\n  " + fence.replaceAll("\n", "\n  "), "> " + fence.replaceAll("\n", "\n> ")]) {
    assert.throws(() => parseDemo(md), contentError(/victim-mail fence must stand on its own/), md);
  }
});

// ---- the stage's recap slide: summary-vulnerability, summary-exploit, summary-fix (required on every lesson) ----

/** The good fixture (it has its summaries and a Recap that links its CWE) with its summary-* keys replaced by `keys`. */
const withKeys = (keys: string) =>
  readFileSync(good, "utf8")
    .replace(/^summary-.*\n/gm, "")
    .replace("severity_reason: A fixture lesson\n", `severity_reason: A fixture lesson\n${keys}`);
const SUMMARY = "summary-vulnerability: The query glues `name` into the SQL.\nsummary-exploit: <b>admin' --</b> signs in as the admin.\nsummary-fix: A bound parameter.\n";

test("the three summary keys are parsed into meta.summary, and the recap's CWE line is kept on the variant", () => {
  assert.deepEqual(parseVariant(withKeys(SUMMARY), "x.md").meta.summary, {
    vulnerability: "The query glues `name` into the SQL.",
    exploit: "<b>admin' --</b> signs in as the admin.",
    fix: "A bound parameter.",
  });
  // The recap's CWE line is read once, at load, and kept on the variant.
  const cwe = { text: "CWE-89: SQL Injection", href: "https://cwe.mitre.org/data/definitions/89.html" };
  assert.deepEqual(parseVariant(withKeys(SUMMARY), "x.md").recapCwe, cwe);
  assert.deepEqual(parseVariant(readFileSync(good, "utf8"), good).recapCwe, cwe);
});

test("a lesson missing any summary-* key is a ContentError naming the key", () => {
  for (const key of ["summary-vulnerability", "summary-exploit", "summary-fix"]) {
    const source = readFileSync(good, "utf8").replace(new RegExp(`^${key}: .*\\n`, "m"), "");
    assert.notEqual(source, readFileSync(good, "utf8"), `the fixture has ${key}`);
    assert.throws(() => parseVariant(source, "x.md"), (e: unknown) => e instanceof ContentError && e.reason.startsWith(`missing front matter key "${key}"`), key);
  }
  assert.throws(() => parseVariant(withKeys(""), "x.md"), (e: unknown) => e instanceof ContentError && e.reason.startsWith('missing front matter key "summary-vulnerability"'));
});

test("a lesson with summaries and no Recap CWE link stops the catalog from loading", async () => {
  const { mkdtemp, mkdir, copyFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "content-"));
  try {
    await mkdir(join(dir, "A03/sql-injection"), { recursive: true });
    await copyFile(fx("bad/summary-no-cwe.md"), join(dir, "A03/sql-injection/summary-no-cwe.md"));
    await assert.rejects(loadCatalog(dir, VARS, FIXTURE_LABS), (e: unknown) => e instanceof ContentError && /summary-no-cwe\.md/.test(e.message) && /Recap has no link to CWE-89/.test(e.reason));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("summary keys: all three, none empty, at most 200 characters, no unknown summary-… key", async () => {
  const { SUMMARY_MAX } = await import("../../presenter/src/content/parse.ts");
  assert.equal(SUMMARY_MAX, 200);
  const refused = (keys: string, reason: RegExp) =>
    assert.throws(() => parseVariant(withKeys(keys), "x.md"), (e: unknown) => e instanceof ContentError && reason.test(e.reason), keys);
  refused("summary-vulnerability: a\n", /summary-exploit/);
  refused("summary-vulnerability: a\nsummary-exploit: b\n", /summary-fix/);
  refused("summary-fix: c\n", /summary-vulnerability/);
  refused(SUMMARY.replace("summary-fix: A bound parameter.", "summary-fix: "), /summary-fix is empty/);
  refused(SUMMARY.replace("A bound parameter.", "x".repeat(201)), /summary-fix is longer than 200 characters/);
  refused(SUMMARY + "summary-impact: d\n", /unknown front matter key "summary-impact"/);
  assert.equal(parseVariant(withKeys(SUMMARY.replace("A bound parameter.", "x".repeat(200))), "x.md").meta.summary?.fix.length, 200);
});

// R9: reset-before's only value is true; leave it out otherwise.
test("reset-before: true is the only accepted value; absent leaves it undefined", () => {
  const withReset = (v: string) => lesson("vulnerable, fixed", FIVE, `reset-before: ${v}\n`);
  assert.equal(parseVariant(withReset("true"), "r.md").meta.resetBefore, true);
  assert.equal(parseVariant(lesson("vulnerable, fixed", FIVE), "r.md").meta.resetBefore, undefined);
  assert.ok(!("resetBefore" in parseVariant(lesson("vulnerable, fixed", FIVE), "r.md").meta));
  for (const bad of ["false", "yes", "", "True", "1"]) {
    assert.throws(() => parseVariant(withReset(bad), "r.md"), (e: unknown) => e instanceof ContentError && e.file === "r.md" && e.reason === 'reset-before must be "true" (leave it out otherwise)', bad);
  }
});

// ---- R10: speaker notes (notes-<n>, notes-what, notes-why, notes-fix, notes-recap) ----

/** A Demo with two Vulnerable steps and one Naive step: notes-1 and notes-2 are the stage's attack. */
const NOTES_DEMO = [
  "## What", "## Demo",
  "**1. Vulnerable.** Look.", "```attacker-terminal\nls\n```", "```attacker-terminal\nid\n```",
  "**2. Naive fix.** Again.", "```attacker-terminal\npwd\n```",
  "## Why", "## Fix", "## Recap",
].join("\n\n");
const withNotes = (keys: string) => parseVariant(lesson("vulnerable, naive, fixed", NOTES_DEMO, keys), "n.md");
const notesRefused = (keys: string, reason: string) =>
  assert.throws(() => withNotes(keys), (e: unknown) => e instanceof ContentError && e.file === "n.md" && e.reason === reason, keys);

test("notes keys are parsed into meta.notes; none leaves it out", () => {
  assert.ok(!("notes" in withNotes("")));
  assert.deepEqual(withNotes("notes-1: Say hello.\nnotes-2: Then `id`.\nnotes-what: W\nnotes-why: Y\nnotes-fix: F\nnotes-recap: R\n").meta.notes, {
    steps: { 1: "Say hello.", 2: "Then `id`." }, what: "W", why: "Y", fix: "F", recap: "R",
  });
  assert.deepEqual(withNotes("notes-recap: R\n").meta.notes, { recap: "R" });
  assert.deepEqual(withNotes(`notes-2: ${"x".repeat(300)}\nnotes-what: ${"y".repeat(600)}\n`).meta.notes?.steps?.[2]?.length, 300);
});

test("notes keys: only the five forms, from 1, not empty, bounded, no control character, within the stage's attack", () => {
  assert.equal(NOTES_PAGE_MAX, 600);
  const unknown = (k: string) => `unknown front matter key "${k}" (notes keys are notes-<n>, notes-what, notes-why, notes-fix and notes-recap)`;
  for (const k of ["notes-demo", "notes", "notes-", "notes-What", "notes-1x", "notesx"]) notesRefused(`${k}: a\n`, unknown(k));
  for (const k of ["notes-0", "notes-01"]) notesRefused(`${k}: a\n`, `${k}: notes steps count from 1`);
  notesRefused("notes-1: \n", "notes-1 is empty");
  notesRefused("notes-fix: \n", "notes-fix is empty");
  notesRefused(`notes-1: ${"x".repeat(301)}\n`, "notes-1 is longer than 300 characters");
  notesRefused(`notes-what: ${"x".repeat(601)}\n`, "notes-what is longer than 600 characters");
  notesRefused("notes-2: a\tb\n", "notes-2 has a control character");
  notesRefused("notes-4: a\n", "notes-4 names a step the Demo doesn't have (it has 3)");
  notesRefused("notes-3: a\n", "notes-3: step 3 is not part of the stage's attack");
});
