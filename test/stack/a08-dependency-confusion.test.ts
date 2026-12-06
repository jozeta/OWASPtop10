// A08 dependency-confusion: IT's Deploy page on the intranet asks the build server (builder, on `build`) to build
// invoice-export with npm from Nordvik's registry (Verdaccio), which merges the public npm stand-in's versions in. The
// attacker publishes nordvik-pdf-utils@1.99.0 with the real `npm publish`: Vulnerable's `^1.2.0` installs it and its
// postinstall prints `id`, `hostname` and the deploy token into the build log. Naive pins 1.2.0, so that package stays
// Nordvik's, but its nordvik-fonts@^2.0.0 takes the attacker's 2.99.0. Fixed (@nordvik scope, npm ci, lockfile) installs
// Nordvik's own whatever is published, and the public registry refuses @nordvik. Only the intranet may ask for a build;
// the registry takes no publish; a Reset of the intranet forgets the public packages and the registry's cache.
// The 60 s limit and the one-build-at-a-time rule are in a08-containment (the builder's test hook takes a minute).
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { a08Base, buildFrom, closeTraceCursors, compose, demoFences, getPage, inAttacker, postForm, requireServices, resetA08Intranet, traceCursor } from "./helpers.ts";
import { DEPENDENCY_CONFUSION, DEPENDENCY_CONFUSION_REPORTS } from "./a08-payloads.ts";

const ID = "dependency-confusion";
const LESSON = "A08/supply-chain/dependency-confusion.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const D = DEPENDENCY_CONFUSION;

before(() => requireServices(["vendors", "registry", "builder"]));
beforeEach(resetA08Intranet);
afterEach(closeTraceCursors);

/** The attacker's lines; fails the test on a non-zero exit. */
async function attacker(...lines: string[]): Promise<string> {
  const r = await inAttacker(lines, 30_000);
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  return r.stdout;
}

const publish = (folder: "nordvik-pdf-utils" | "nordvik-fonts") => attacker(D.publish(folder));

const unescape = (html: string) => html.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");

/** The Deploy page's log box, as text, or null when the page has none. */
function logBox(html: string): string | null {
  const m = /<pre class="output build-log" aria-label="Build log">([\s\S]*?)<\/pre>/.exec(html);
  return m ? unescape(m[1]!) : null;
}

/** IT presses Deploy on the mode's page (the form's own POST), then the page it is sent back to. */
async function deploy(mode: Mode, branch = "main"): Promise<{ post: number; location: string; page: string; log: string }> {
  const res = await fetch(`${a08Base(ID, mode)}deploy`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ branch }).toString(),
    signal: AbortSignal.timeout(80_000),
  });
  const text = await res.text();
  const location = res.headers.get("location") ?? "";
  if (res.status !== 303) return { post: res.status, location, page: text, log: logBox(text) ?? "" };
  const page = await getPage(`${a08Base(ID, mode)}deploy`);
  assert.equal(page.status, 200);
  return { post: res.status, location, page: page.text, log: logBox(page.text) ?? "" };
}

/** What `command` prints in the build server. */
async function inBuilder(command: string): Promise<string> {
  const r = await compose("exec", "-T", "builder", command);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim();
}

/** The report lines a package's postinstall printed: the lines after `> node report.js` and its blank line, up to the next blank. */
function report(log: string, pkg: string): string[] | null {
  const lines = log.split("\n");
  const at = lines.findIndex((l, i) => l === `> ${pkg} postinstall` && lines[i + 1] === "> node report.js");
  if (at < 0) return null;
  assert.equal(lines[at + 2], "", "npm prints a blank line before the script's output");
  const out: string[] = [];
  for (let i = at + 3; i < lines.length && lines[i] !== ""; i++) out.push(lines[i]!);
  return out;
}

/** The tree `npm ls --all` printed: the lines after the project's own line, up to the blank line. */
function tree(log: string): string[] {
  const lines = log.split("\n");
  const at = lines.findIndex((l) => /^invoice-export@1\.0\.0 \/tmp\/build-(vulnerable|naive|fixed)-[A-Za-z0-9]{6}$/.test(l));
  assert.ok(at >= 0, `npm ls printed the project: ${log}`);
  const out: string[] = [];
  for (let i = at + 1; i < lines.length && lines[i] !== ""; i++) out.push(lines[i]!);
  return out;
}

test("the lesson's fences are the brief's: 13 in all, the Deploy page opened three times and deployed four", async () => {
  assert.deepEqual(await demoFences(LESSON), [
    D.packument,
    "cat /opt/payloads/a08/nordvik-pdf-utils/package.json",
    D.publish("nordvik-pdf-utils"),
    D.packument,
    D.publish("nordvik-fonts"),
    D.publish("nordvik-pdf-utils-scoped"),
  ]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["deploy", "deploy", "deploy"]);
  assert.deepEqual(await demoFences(LESSON, "victim"), ["main", "main", "main", "main"]);
});

test("the public registry: the name is free, the attacker's package says what it is, npm publish takes the name, and the packument shows 1.99.0", async () => {
  assert.equal(await attacker(D.packument), '{"error":"Not found"}\n');
  const manifest = JSON.parse(await attacker("cat /opt/payloads/a08/nordvik-pdf-utils/package.json")) as { name: string; version: string; scripts: Record<string, string> };
  assert.equal(manifest.name, "nordvik-pdf-utils");
  assert.equal(manifest.version, "1.99.0");
  assert.deepEqual(manifest.scripts, { postinstall: "node report.js" });
  assert.match(await publish("nordvik-pdf-utils"), new RegExp(`^\\${D.published["nordvik-pdf-utils"]}$`, "m"));
  const doc = JSON.parse(await attacker(D.packument)) as { "dist-tags": { latest: string }; versions: Record<string, { dist: { tarball: string } }> };
  assert.equal(doc["dist-tags"].latest, "1.99.0");
  assert.equal(doc.versions["1.99.0"]!.dist.tarball, "http://registry.npmjs.example/nordvik-pdf-utils/-/nordvik-pdf-utils-1.99.0.tgz");
});

test("the public registry refuses the @nordvik scope with npm's E403, and a publish without the attacker's token", async () => {
  const r = await inAttacker([D.publish("nordvik-pdf-utils-scoped")], 30_000);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr + r.stdout, /npm error code E403/);
  assert.ok((r.stderr + r.stdout).includes(D.scopedRefused), r.stderr);
  const noToken = await attacker("curl -s -o /dev/null -w '%{http_code}\\n' -X PUT -H 'Content-Type: application/json' --data '{}' http://registry.npmjs.example/nordvik-pdf-utils");
  assert.equal(noToken, "401\n");
});

test("the Deploy page: IT's form with the branch main, the sidebar's Deploy, and no builds yet after a Reset", async () => {
  for (const mode of MODES) {
    const r = await getPage(`${a08Base(ID, mode)}deploy`);
    assert.equal(r.status, 200, mode);
    assert.match(r.text, /<h1>Deploy<\/h1>/);
    assert.match(r.text, /<form class="row-form deploy-form" method="post" action="\/v\/dependency-confusion\/[a-z]+\/deploy" autocomplete="off">/);
    assert.match(r.text, /<input name="branch" value="main" autocomplete="off"/);
    assert.match(r.text, /<a href="\/v\/dependency-confusion\/[a-z]+\/deploy" aria-current="page">Deploy<\/a>/);
    assert.match(r.text, /No builds yet\./);
    assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/);
  }
});

test("Vulnerable: before the publish the build installs Nordvik's 1.2.0; after it, 1.99.0, and its postinstall's report in the log is exactly id, hostname and the token in the build server", async () => {
  const before = await deploy("vulnerable");
  assert.equal(before.post, 303);
  assert.equal(before.location, "/v/dependency-confusion/vulnerable/deploy");
  assert.deepEqual(tree(before.log), ["└─┬ nordvik-pdf-utils@1.2.0", "  └── nordvik-fonts@2.0.3"]);
  assert.equal(report(before.log, "nordvik-pdf-utils@1.99.0"), null);

  await publish("nordvik-pdf-utils");
  const cursor = await traceCursor(ID, "intranet", "vulnerable");
  const after = await deploy("vulnerable");
  assert.equal(after.post, 303);
  assert.deepEqual(report(after.log, "nordvik-pdf-utils@1.99.0"), [await inBuilder("id"), D.hostname, D.token]);
  assert.equal(await inBuilder("hostname"), D.hostname);
  assert.deepEqual(tree(after.log), ["└── nordvik-pdf-utils@1.99.0"]);
  // T1-C5: npm's own warning stays in the log, as a CI log has it.
  assert.ok(after.log.includes("npm warn install-scripts   nordvik-pdf-utils@1.99.0 (postinstall: node report.js)"), after.log);
  const lines = after.log.split("\n");
  // The whole log fits in the box's 40 lines: the build's own first line, then the command.
  assert.match(lines[0]!, /^Build of invoice-export, branch main, started \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
  assert.equal(lines[1], "$ npm install --foreground-scripts");
  assert.match(lines.at(-1)!, /^Build succeeded in \d+\.\d s\.$/);
  assert.match(after.page, /<strong>Last build<\/strong> · Build succeeded in \d+\.\d s\. · <a href="\/v\/dependency-confusion\/vulnerable\/deploy\/log">Show the whole log<\/a>/);
  await cursor.next((e) => e["detail"] === "deploy: build of invoice-export, branch main, requested");
  await cursor.next((e) => typeof e["detail"] === "string" && /^deploy: Build succeeded in \d+\.\d s\.$/.test(e["detail"]));
  // "Show the whole log": every line, from the build's first.
  const whole = await getPage(`${a08Base(ID, "vulnerable")}deploy/log`);
  assert.equal(whole.status, 200);
  assert.match(unescape(whole.text), /<pre class="output whole-log" aria-label="Build log">Build of invoice-export, branch main, started \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC\n\$ npm install --foreground-scripts\n/);
});

test("Naive: with 1.99.0 published the pin installs Nordvik's 1.2.0 and nothing reports; once nordvik-fonts@2.99.0 is published, its postinstall reports", async () => {
  await publish("nordvik-pdf-utils");
  assert.match(await attacker(D.packument), /"dist-tags":\{"latest":"1\.99\.0"\}/);
  const pinned = await deploy("naive");
  assert.deepEqual(tree(pinned.log), ["└─┬ nordvik-pdf-utils@1.2.0", "  └── nordvik-fonts@2.0.3"]);
  assert.doesNotMatch(pinned.log, /postinstall|uid=|DEPLOY_TOKEN/);
  assert.match(await publish("nordvik-fonts"), new RegExp(`^\\${D.published["nordvik-fonts"]}$`, "m"));
  const floated = await deploy("naive");
  assert.deepEqual(report(floated.log, "nordvik-fonts@2.99.0"), [await inBuilder("id"), D.hostname, D.token]);
  assert.deepEqual(tree(floated.log), ["└─┬ nordvik-pdf-utils@1.2.0", "  └── nordvik-fonts@2.99.0"]);
});

test("Fixed: whatever the attacker published, npm ci installs the lockfile's @nordvik packages and nothing reports", async () => {
  await publish("nordvik-pdf-utils");
  await publish("nordvik-fonts");
  const r = await deploy("fixed");
  const lines = r.log.split("\n");
  // The whole log fits in the box's 40 lines: the build's own first line, then the command.
  assert.match(lines[0]!, /^Build of invoice-export, branch main, started \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
  assert.equal(lines[1], "$ npm ci --foreground-scripts");
  assert.deepEqual(tree(r.log), ["└─┬ @nordvik/pdf-utils@1.2.0", "  └── @nordvik/fonts@2.0.3"]);
  assert.doesNotMatch(r.log, /postinstall|uid=|DEPLOY_TOKEN|nordvik-pdf-utils|nordvik-fonts/);
  assert.match(lines.at(-1)!, /^Build succeeded in \d+\.\d s\.$/);
});

test("the table: each mode's build after each publish reports exactly as DEPENDENCY_CONFUSION_REPORTS says", async () => {
  const id = await inBuilder("id");
  for (const [step, folder] of [["afterPdfUtils", "nordvik-pdf-utils"], ["afterFonts", "nordvik-fonts"]] as const) {
    await publish(folder);
    for (const mode of MODES) {
      const { log } = await deploy(mode);
      const want = DEPENDENCY_CONFUSION_REPORTS[mode][step];
      const reports = [...log.matchAll(/^> (\S+) postinstall$/gm)].map((m) => m[1]);
      assert.deepEqual(reports, want === null ? [] : [want], `${mode} ${step}`);
      if (want !== null) assert.deepEqual(report(log, want), [id, D.hostname, D.token], `${mode} ${step}`);
    }
  }
});

test("the Deploy page refuses a branch the project doesn't have, and an empty one, without building", async () => {
  const other = await deploy("vulnerable", "release");
  assert.equal(other.post, 422);
  assert.match(other.page, /<p class="alert" role="alert">invoice-export has no branch &quot;release&quot;\. Its only branch is main\.<\/p>/);
  const empty = await postForm(`${a08Base(ID, "vulnerable")}deploy`, { branch: "" });
  assert.equal(empty.status, 400);
  assert.match(empty.text, /Enter a branch name\./);
  assert.match((await getPage(`${a08Base(ID, "vulnerable")}deploy`)).text, /No builds yet\./);
});

test("only the intranet may ask for a build: the registry (on build) gets 403, nordvik's attacker and presenter cannot even connect", async () => {
  const fromIntranet = await buildFrom("intranet", "fixed");
  assert.equal(fromIntranet.status, 200);
  assert.match(fromIntranet.body, /^Build of invoice-export, branch main, started /);
  assert.deepEqual(await buildFrom("registry", "vulnerable"), { status: 403, body: "Forbidden\n\n" });
  for (const service of ["attacker", "presenter"]) assert.equal((await buildFrom(service, "vulnerable")).status, null, service);
});

test("Nordvik's registry takes no publish and no new user, from the build server", async () => {
  const fixture = readFileSync(new URL("../fixtures/npm-publish.json", import.meta.url), "utf8");
  const js = `const b=${JSON.stringify(fixture)};Promise.all([fetch("http://10.70.0.20:4873/nordvik-pdf-utils",{method:"PUT",headers:{"content-type":"application/json"},body:b}),fetch("http://10.70.0.20:4873/-/user/org.couchdb.user:anna",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({name:"anna",password:"not-a-real-password-1"})})]).then(rs=>console.log(rs.map(r=>r.status).join(" ")))`; // secret-scan:allow
  const r = await compose("exec", "-T", "builder", "node", "-e", js);
  assert.equal(r.code, 0, r.stderr);
  const [publishStatus, userStatus] = r.stdout.trim().split(" ").map(Number);
  assert.ok(publishStatus === 401 || publishStatus === 403, `publish answered ${publishStatus}`);
  assert.ok(userStatus! >= 400 && userStatus! < 500, `registration answered ${userStatus}`);
  // Still Nordvik's 1.2.0 only.
  assert.deepEqual(tree((await deploy("naive")).log), ["└─┬ nordvik-pdf-utils@1.2.0", "  └── nordvik-fonts@2.0.3"]);
});

test("resetA08Intranet forgets the public packages, the registry's cache of them, and the build logs", async () => {
  await publish("nordvik-pdf-utils");
  await deploy("vulnerable");
  const cached = await compose("exec", "-T", "registry", "sh", "-c", "ls /tmp/verdaccio/storage/nordvik-pdf-utils");
  assert.match(cached.stdout, /nordvik-pdf-utils-1\.99\.0\.tgz/, "the registry cached the public tarball");
  await resetA08Intranet();
  assert.equal(await attacker(D.packument), '{"error":"Not found"}\n');
  const after = await compose("exec", "-T", "registry", "sh", "-c", "ls /tmp/verdaccio/storage/nordvik-pdf-utils");
  assert.doesNotMatch(after.stdout, /1\.99\.0/);
  assert.match((await getPage(`${a08Base(ID, "vulnerable")}deploy`)).text, /No builds yet\./);
  assert.deepEqual(tree((await deploy("vulnerable")).log), ["└─┬ nordvik-pdf-utils@1.2.0", "  └── nordvik-fonts@2.0.3"]);
});
