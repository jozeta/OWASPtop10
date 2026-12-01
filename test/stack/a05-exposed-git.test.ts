// A05 exposed-git: the intranet's staff handbook is deployed with `git pull` straight into the web root. Vulnerable
// serves the checkout and lists folders, so ffuf finds .git and git-dumper rebuilds the history, whose first commit
// has the editor's password in config.php (moved out in 2021, never changed). Naive refuses .git, but the deploy
// script's backup archive of the checkout, .git included, sits beside it. Fixed serves only the built site in
// public/, refuses every dotfile and archive, and the password was changed. The mode files are Apache's own
// configuration (vulnerable.conf, naive.conf, fixed.conf).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { promisify } from "node:util";
import { ORIGINS, a05Base, closeTraceCursors, compose, demoFence, demoFences, getPage, inAttacker, postForm, resetA05Intranet, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "exposed-git";
const LESSON = "A05/exposed-files/git-folder.md";
type Mode = "vulnerable" | "naive" | "fixed";
const base = (mode: Mode) => a05Base(ID, mode);
const OLD_SECRET = "Midnattsol-Handbook-19"; // secret-scan:allow (the lesson's demo password)
const NEW_SECRET = "Kvällssol-Handbok-22"; // secret-scan:allow (Fixed's changed demo password)
const REFUSED = "Wrong editor name or password.";
const ROOT = new URL("../../", import.meta.url).pathname;
/** A gzip file's first two bytes, as rawGet's latin1 text has them. */
const GZIP = "\u001f\u008b";

beforeEach(resetA05Intranet);
afterEach(closeTraceCursors);

/** A GET with the path sent exactly as written (fetch would normalise `/./`, `%2e` and the like). */
function rawGet(path: string): Promise<{ status: number; text: string }> {
  const { hostname, port } = new URL(ORIGINS.intranet);
  return new Promise((resolve, reject) => {
    const req = request({ host: hostname, port, path, method: "GET", headers: { host: `${hostname}:${port}` }, timeout: 10_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("latin1") }));
    });
    req.on("timeout", () => req.destroy(new Error(`rawGet ${path} timed out`)));
    req.on("error", reject);
    req.end();
  });
}

const signIn = (mode: Mode, editor: string, secret: string): Promise<PageResult> => postForm(`${base(mode)}admin/`, { editor, secret });
function session(r: PageResult): string {
  const pair = r.setCookies.map((c) => c.split(";")[0]!).filter((c) => c.startsWith("HANDBOOK=")).at(-1);
  assert.ok(pair, `a HANDBOOK cookie: ${r.setCookies.join(" | ")}`);
  return pair;
}
/** Signs in and opens Handbook admin: the heading, the editor, and the salary draft with its figures. */
async function adminOpens(mode: Mode, secret: string): Promise<void> {
  const r = await signIn(mode, "handbook", secret);
  assert.equal(r.status, 303, `${mode}: ${r.text.slice(0, 300)}`);
  assert.equal(r.location, `/v/${ID}/${mode}/admin/`);
  const page = await getPage(`${base(mode)}admin/`, session(r));
  assert.equal(page.status, 200, mode);
  assert.match(page.text, /<h1>Handbook admin<\/h1>/, mode);
  assert.match(page.text, /Signed in as <strong>handbook<\/strong>/, mode);
  assert.match(page.text, /<h2 class="handbook-h2">Drafts<\/h2>\s*<ol class="handbook-drafts"><li><strong>Salary review 2022 \(HR only, draft\)<\/strong>/, mode);
  assert.match(page.text, /Ingrid Sandberg 98 500 to 102 000 SEK/, mode);
}
function refused(r: PageResult, what: string): void {
  assert.equal(r.status, 200, what);
  assert.ok(r.text.includes(`<p class="alert" role="alert">${REFUSED}</p>`), `${what}: the refusal`);
  assert.match(r.text, /<input name="editor" type="text"/, `${what}: the form again`);
  assert.doesNotMatch(r.text, /Salary review/, what);
  assert.equal(r.setCookies.filter((c) => c.startsWith("HANDBOOK=")).length, 0, `${what}: no session`);
}
/**
 * A 404 with nothing of the repository and nobody signed in. Unless `bare` (Apache's own answer, as for an encoded
 * slash), it is the handbook's own "Page not found", with nobody signed in: the Victim pane is the attacker's
 * browser, not a staff member's.
 */
function notFound(r: { status: number; text: string }, what: string, bare = false): void {
  assert.equal(r.status, 404, what);
  assert.doesNotMatch(r.text, /Signed in as/, `${what}: nobody signed in`);
  if (!bare) {
    assert.match(r.text, /<h1>Page not found<\/h1>/, `${what}: the handbook's 404 page`);
    assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/, `${what}: frame.js`);
  }
  assert.doesNotMatch(r.text, /ref: refs\/heads\/main|repositoryformatversion|Index of|admin_password/, `${what}: nothing of the repository`);
  assert.ok(!r.text.startsWith(GZIP), `${what}: no archive`);
}

/** The lesson's terminal fence (the one that contains `match`), run in the attacker box with the 10 s bound. */
async function fence(match: string): Promise<string> {
  const r = await inAttacker([await demoFence(LESSON, "attacker-terminal", match)], 10_000);
  assert.equal(r.code, 0, `${match}: ${r.stderr}`);
  return r.stdout;
}
const ffufHits = async (mode: Mode): Promise<string[]> => (await fence(`/v/exposed-git/${mode}/FUZZ`)).split("\n").map((l) => l.trim()).filter(Boolean).sort();

test("the lesson's fences are the brief's", async () => {
  const ffuf = (mode: Mode) => `ffuf -s -mc 200 -w /opt/wordlists/a05-leftovers.txt -u http://intranet:8080/v/exposed-git/${mode}/FUZZ`;
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), [
    ffuf("vulnerable"),
    "rm -rf ~/handbook-vulnerable && git-dumper http://intranet:8080/v/exposed-git/vulnerable/.git/ ~/handbook-vulnerable",
    "git --no-pager -C ~/handbook-vulnerable log -p -S admin_password",
    ffuf("naive"),
    "mkdir -p ~/naive && curl -s http://intranet:8080/v/exposed-git/naive/handbook-backup.tar.gz | tar xz -C ~/naive",
    "git --no-pager -C ~/naive/handbook log -p -S admin_password",
    ffuf("fixed"),
  ]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), [".git/", "admin/", ".git/", "admin/", "admin/"]);
  assert.deepEqual(await demoFences(LESSON, "victim"), ["handbook", OLD_SECRET, "handbook", OLD_SECRET, "handbook", OLD_SECRET]);
});

test("the repository's head commit id is the same on two builds, and the deployed one is that commit", async () => {
  const run = promisify(execFile);
  const stage = async (target: string) =>
    (await run("docker", ["build", "-q", "--target", target, "-f", "targets/intranet/Dockerfile", "."], { cwd: ROOT, timeout: 300_000 })).stdout.trim();
  const inStage = async (image: string, script: string) =>
    (await run("docker", ["run", "--rm", "--network", "none", "--entrypoint", "sh", image, "-c", `set -e; ${script}`], { timeout: 120_000 })).stdout.trim().split("\n");
  // The Dockerfile's handbook stage (alpine/git): two runs give the same commit, and the same files and modes in Naive's checkout.
  const tree = "(cd $o/naive && find . | sort | xargs stat -c '%a %n' && find . -type f | sort | xargs sha256sum) | sha256sum | cut -d' ' -f1";
  const [headA, treeA, headB, treeB] = await inStage(await stage("handbook"), `for o in /a /b; do sh /src/make-repo.sh /src/handbook $o; git -C $o/vulnerable rev-parse HEAD; ${tree}; done`);
  assert.match(headA ?? "", /^[0-9a-f]{40}$/);
  assert.equal(headB, headA, "the same commit id on two builds");
  assert.equal(treeB, treeA, "the same checkout, byte for byte and mode for mode, on two builds");
  // The archive stage (the pinned php image's GNU tar and gzip, no network): two runs give the same bytes, and those are the bytes Naive serves.
  const [tarA, tarB] = await inStage(await stage("archive"), "for o in /a /b; do sh /make-archive.sh /out/naive $o.tar.gz; sha256sum $o.tar.gz | cut -d' ' -f1; done");
  assert.match(tarA ?? "", /^[0-9a-f]{64}$/);
  assert.equal(tarB, tarA, "the same archive bytes on two builds");
  const served = await fetch(`${base("naive")}handbook-backup.tar.gz`);
  assert.equal(createHash("sha256").update(Buffer.from(await served.arrayBuffer())).digest("hex"), tarA, "the intranet serves that archive");
  const deployed = await getPage(`${base("vulnerable")}.git/refs/heads/main`);
  assert.equal(deployed.status, 200);
  assert.equal(deployed.text.trim(), headA, "the intranet serves that commit");
  // The intranet's image ships the checkouts, not git.
  const git = await compose("exec", "-T", "intranet", "sh", "-c", "command -v git || echo none");
  assert.equal(git.stdout.trim(), "none");
});

test("vulnerable: ffuf lists .git/HEAD and .git/config; .git/ is an Index of; git-dumper restores config.php's history; the old password opens Handbook admin with the salary draft", async () => {
  assert.deepEqual(await ffufHits("vulnerable"), [".git/HEAD", ".git/config"]);
  const listing = await getPage(`${base("vulnerable")}.git/`);
  assert.equal(listing.status, 200);
  assert.match(listing.text, /<title>Index of \/v\/exposed-git\/vulnerable\/\.git<\/title>/);
  for (const name of ["HEAD", "config", "objects/", "refs/", "logs/"]) assert.match(listing.text, new RegExp(`href="${name.replace(".", "\\.")}"`), name);
  assert.doesNotMatch(listing.text, /frame\.js/, "Apache's own page");
  const head = await getPage(`${base("vulnerable")}.git/HEAD`);
  assert.equal(head.text, "ref: refs/heads/main\n");

  // Run twice: the rm -rf makes a second run (or Reset and replay) work.
  await fence("git-dumper");
  await fence("git-dumper");
  const log = await fence("~/handbook-vulnerable log");
  assert.match(log, /Read the admin password from the server, not the repo/);
  assert.match(log, /Staff handbook site/);
  assert.match(log, /^\+ {4}'admin_password' => 'Midnattsol-Handbook-19',$/m);
  assert.match(log, /^- {4}'admin_password' => 'Midnattsol-Handbook-19',$/m);
  assert.match(log, /^Author: Henrik Dahl <henrik\.dahl@nordvik\.example>$/m);

  const page = await getPage(`${base("vulnerable")}index.php`);
  assert.equal(page.status, 200);
  assert.match(page.text, /<h1>Staff handbook<\/h1>/);
  assert.match(page.text, /<a href="admin\/">Handbook admin<\/a>/);
  await adminOpens("vulnerable", OLD_SECRET);
});

test("naive: every spelling of .git answers 404 with no body from the repo; ffuf finds only handbook-backup.tar.gz; the archive's history has the password; it opens Handbook admin", async () => {
  const b = "/v/exposed-git/naive";
  for (const p of ["/.git/HEAD", "/.git/", "/.git", "/%2egit/HEAD", "//.git/HEAD", "/.git%2FHEAD", "/./.git/HEAD", "/.git/config", "/admin/../.git/HEAD"]) notFound(await rawGet(b + p), `naive${p}`, p.includes("%2F"));
  // The intranet's own 404 page (ErrorDocument), with its look.
  const page404 = await rawGet(`${b}/.git/`);
  assert.match(page404.text, /<h1>Page not found<\/h1>/);
  assert.match(page404.text, /<script src="\/static\/frame\.js" defer><\/script>/);

  assert.deepEqual(await ffufHits("naive"), ["handbook-backup.tar.gz"]);
  await fence("handbook-backup.tar.gz | tar xz");
  await fence("handbook-backup.tar.gz | tar xz");
  const log = await fence("~/naive/handbook log");
  assert.match(log, /^\+ {4}'admin_password' => 'Midnattsol-Handbook-19',$/m);
  assert.match(log, /Read the admin password from the server, not the repo/);
  await adminOpens("naive", OLD_SECRET);
});

test("fixed: ffuf finds nothing; .git/HEAD, .env, config.php and the archive (any case) are 404; the old password is refused; index.php is 200; the changed password opens Handbook admin", async () => {
  assert.deepEqual(await ffufHits("fixed"), []);
  const b = "/v/exposed-git/fixed";
  for (const p of ["/.git/HEAD", "/.git/", "/%2egit/HEAD", "//.git/HEAD", "/.git%2FHEAD", "/./.git/HEAD", "/.env", "/config.php", "/lib.php/../config.php", "/handbook-backup.tar.gz", "/HANDBOOK-BACKUP.TAR.GZ", "/backup.zip", "/admin/.htpasswd", "/public/index.php",
    "/config.php~", "/index.php~", "/INDEX.PHP.ORIG", "/config.php.orig", "/handbook.tar", "/handbook.TAR", "/site.gz", "/handbook.7z", "/Handbook.7Z"]) {
    notFound(await rawGet(b + p), `fixed${p}`, p.includes("%2F"));
  }
  const index = await getPage(`${base("fixed")}index.php`);
  assert.equal(index.status, 200);
  assert.match(index.text, /<h1>Staff handbook<\/h1>/);
  assert.equal((await getPage(`${base("fixed")}travel.php`)).status, 200);
  assert.equal((await getPage(base("fixed"))).status, 200, "the folder is the front page, not a listing");
  refused(await signIn("fixed", "handbook", OLD_SECRET), "fixed: the old password");
  await adminOpens("fixed", NEW_SECRET);
});

test("the handbook's pages have its own sidebar (no Directory), and its 404 links back to the handbook's index.php from any depth", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const b = `/v/exposed-git/${mode}/`;
    const home = `<a href="${b}index.php"`;
    // Under ErrorDocument the 404 runs for the missing URL, so a relative link would resolve against it.
    for (const path of ["no-such-page.php", "admin/no-such-page.php", ".git/index.php", "a/b/c/"]) {
      if (mode === "vulnerable" && path.startsWith(".git/")) continue; // Vulnerable serves the checkout's .git.
      const r = await rawGet(b + path);
      notFound(r, `${mode} ${path}`);
      assert.ok(r.text.includes(`<p>${home}>Back to the handbook</a></p>`), `${mode} ${path}: an absolute link to the handbook`);
      assert.doesNotMatch(r.text, /aria-current/, `${mode} ${path}: no page of the sidebar is the 404`);
      assert.doesNotMatch(r.text, />Directory</, `${mode} ${path}: no Directory`);
      assert.ok(r.text.includes(`<li>${home}>Handbook</a></li>`), `${mode} ${path}: the sidebar's way back`);
    }
    for (const [path, label] of [["index.php", "Handbook"], ["travel.php", "Travel policy"], ["admin/", "Handbook admin"]] as const) {
      const r = await getPage(`${base(mode)}${path}`);
      assert.equal(r.status, 200, `${mode} ${path}`);
      assert.doesNotMatch(r.text, />Directory</, `${mode} ${path}: no Directory`);
      assert.ok(r.text.includes(`<a href="${b}${path}" aria-current="page">${label}</a>`), `${mode} ${path}: the open page`);
      assert.equal((r.text.match(/aria-current/g) ?? []).length, 1, `${mode} ${path}: one current page`);
    }
  }
});

test("each mode's conf patterns match only its own base", async () => {
  // Naive's and Fixed's rules leave Vulnerable's .git alone, and Fixed's archive rule leaves Naive's archive alone.
  assert.equal((await rawGet("/v/exposed-git/vulnerable/.git/HEAD")).status, 200);
  assert.equal((await rawGet("/v/exposed-git/vulnerable/.git/config")).status, 200);
  const archive = await rawGet("/v/exposed-git/naive/handbook-backup.tar.gz");
  assert.equal(archive.status, 200);
  assert.ok(archive.text.startsWith(GZIP), "a gzip file");
  // And back: the same paths under the other modes are refused.
  for (const mode of ["naive", "fixed"]) notFound(await rawGet(`/v/exposed-git/${mode}/.git/HEAD`), `${mode} .git/HEAD`);
  notFound(await rawGet("/v/exposed-git/fixed/handbook-backup.tar.gz"), "fixed archive");
  notFound(await rawGet("/v/exposed-git/vulnerable/handbook-backup.tar.gz"), "vulnerable has no archive");
  // A neighbouring prefix is no mode's base.
  // (the intranet router's own 404: no mode serves that path)
  const neighbour = await rawGet("/v/exposed-git/vulnerablex/.git/HEAD");
  assert.equal(neighbour.status, 404, "vulnerablex");
  assert.doesNotMatch(neighbour.text, /ref: refs\/heads\/main/, "vulnerablex");
  // Only the old password opens Vulnerable and Naive; only the new one opens Fixed.
  refused(await signIn("vulnerable", "handbook", NEW_SECRET), "vulnerable: the new password");
  refused(await signIn("naive", "handbook", NEW_SECRET), "naive: the new password");
  refused(await signIn("vulnerable", "admin", OLD_SECRET), "vulnerable: another editor name");
});

test("every HANDBOOK cookie's Path is the mode's base, and a session works only in its own mode", async () => {
  const cookies: Record<string, string> = {};
  for (const [mode, secret] of [["vulnerable", OLD_SECRET], ["naive", OLD_SECRET], ["fixed", NEW_SECRET]] as const) {
    const r = await signIn(mode, "handbook", secret);
    assert.equal(r.status, 303, mode);
    for (const c of r.setCookies.filter((c) => c.startsWith("HANDBOOK="))) {
      assert.match(c, new RegExp(`; path=/v/${ID}/${mode}/(;|$)`, "i"), `${mode}: ${c}`);
      assert.match(c, /; HttpOnly/i, `${mode}: ${c}`);
      assert.match(c, /; SameSite=Lax/i, `${mode}: ${c}`);
    }
    cookies[mode] = session(r);
  }
  const other = await getPage(`${base("naive")}admin/`, cookies["vulnerable"]);
  assert.doesNotMatch(other.text, /Salary review/, "a Vulnerable session is worth nothing under Naive");
  const out = await postForm(`${base("vulnerable")}admin/?signout`, {}, cookies["vulnerable"]);
  assert.equal(out.status, 303);
  assert.doesNotMatch((await getPage(`${base("vulnerable")}admin/`, cookies["vulnerable"])).text, /Salary review/, "signed out");
});

test("every handbook page carries data-presenter-origin and /static/frame.js", async () => {
  const pages: [string, PageResult][] = [
    ["index.php", await getPage(`${base("vulnerable")}index.php`)],
    ["travel.php", await getPage(`${base("vulnerable")}travel.php`)],
    ["admin/", await getPage(`${base("vulnerable")}admin/`)],
    ["refused", await signIn("vulnerable", "handbook", "wrong")],
    ["fixed admin/", await getPage(`${base("fixed")}admin/`)],
  ];
  for (const [name, r] of pages) {
    assert.equal(r.status, 200, name);
    assert.match(r.text, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:\d+">/, name);
    assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/, name);
    assert.doesNotMatch(r.text, /<script>|style="/, `${name}: no inline script or style`);
  }
  assert.match(pages[2]![1].text, /<input name="secret" type="text" class="masked"/);
  assert.match(pages[2]![1].text, /<form class="signin-form" method="post" action="" autocomplete="off">/);
});

test("the trace: Apache's static answers post nothing; the admin page notes the refusal and the sign-in", async () => {
  const cur = await traceCursor(ID, "intranet", "vulnerable");
  await getPage(`${base("vulnerable")}.git/HEAD`);
  await getPage(`${base("vulnerable")}.git/`);
  await signIn("vulnerable", "handbook", "wrong");
  const first = await cur.next((e) => e["mode"] === "vulnerable");
  assert.deepEqual([first["kind"], first["detail"]], ["session", "handbook: sign-in refused"], "the first event after the downloads is the refusal");
  const later = await traceCursor(ID, "intranet", "naive");
  await signIn("naive", "handbook", OLD_SECRET);
  const ok = await later.next((e) => e["mode"] === "naive");
  assert.deepEqual([ok["kind"], ok["detail"]], ["session", "handbook: editor signed in"]);
});
