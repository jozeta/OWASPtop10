// CI/CD lab, the forge end to end on loopback with the machine's own git (Task 2): the seed script makes the same
// repositories twice; a clone needs an account; a branch push opens its pull request and the build face's API shows
// it; a refused ref is answered with git's own "[remote rejected]"; a push over 256 KiB is refused; pushes to one
// repository run one at a time; the archive and the API answer only their clients; a Reset puts the seeds back.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { promisify } from "node:util";
import { Forge } from "../../targets/forge/src/forge.ts";
import type { Pushed } from "../../targets/forge/src/forge.ts";
import { createBuildFace, createLocalFace, createNordvikFace } from "../../targets/forge/src/api.ts";
import { FORGE_VARIANTS } from "../../targets/forge/src/variants/index.ts";
import { SELFTEST_PASSWORD, SELFTEST_TOKEN, SELFTEST_USER } from "../../targets/forge/src/variants/forge-selftest/index.ts";

const run = promisify(execFile);
const SEED_SCRIPT = new URL("../../targets/forge/seed/make-repos.sh", import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), "forge-http-"));
const HOME = join(dir, "home");
execFileSync("mkdir", ["-p", HOME]);
// The client's git: no system or user config (no keychain helper), no prompt, a fixed identity.
const ENV = {
  PATH: process.env["PATH"] ?? "/usr/bin:/bin",
  HOME,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Kali",
  GIT_AUTHOR_EMAIL: "kali@attacker.example",
  GIT_COMMITTER_NAME: "Kali",
  GIT_COMMITTER_EMAIL: "kali@attacker.example",
};
const gitc = async (cwd: string, ...args: string[]) => {
  try {
    const r = await run("git", args, { cwd, env: ENV, maxBuffer: 10_000_000 });
    return { code: 0, out: r.stdout + r.stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? 1, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
};

let forge: Forge;
const servers: Server[] = [];
let gitBase = "";
let buildBase = "";
let strangerBase = "";
let localBase = "";
const pushed: Pushed[] = [];

async function serve(listener: Parameters<typeof createServer>[1]): Promise<string> {
  const s = createServer(listener!);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

before(async () => {
  await run("sh", [SEED_SCRIPT, join(dir, "seed")], { env: { PATH: ENV.PATH } });
  forge = new Forge({ root: join(dir, "repos"), seedRoot: join(dir, "seed"), variants: FORGE_VARIANTS });
  await forge.start();
  forge.onPushed.push(async (p) => {
    pushed.push(p);
  });
  gitBase = await serve(createNordvikFace(forge));
  buildBase = await serve(createBuildFace(forge, { apiClients: new Set(["127.0.0.1"]), archiveClients: new Set(["127.0.0.1"]) }));
  strangerBase = await serve(createBuildFace(forge, { apiClients: new Set(["10.70.0.13"]), archiveClients: new Set(["10.70.0.10"]) }));
  localBase = await serve(createLocalFace(forge));
});
after(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

const url = (mode = "vulnerable", user = SELFTEST_USER, secret = SELFTEST_PASSWORD) => `${gitBase.replace("http://", `http://${user}:${secret}@`)}/forge-selftest/${mode}.git`;
const api = async (path: string, base = buildBase) => {
  const res = await fetch(`${base}/api/forge-selftest/${path}`);
  return { status: res.status, body: res.status === 200 ? ((await res.json()) as Record<string, unknown>) : await res.text() };
};

async function cloneTo(name: string, mode = "vulnerable") {
  const to = join(dir, name);
  const r = await gitc(dir, "clone", "-q", url(mode), to);
  assert.equal(r.code, 0, r.out);
  return to;
}
async function commitFile(tree: string, file: string, content: string | Buffer, message: string) {
  writeFileSync(join(tree, file), content);
  await gitc(tree, "add", file);
  const r = await gitc(tree, "commit", "-q", "-m", message);
  assert.equal(r.code, 0, r.out);
  return (await gitc(tree, "rev-parse", "HEAD")).out.trim();
}

test("the seed script makes the same repositories every time: fifteen lessons' modes and the selftest's, each with the seed's commits on main", async () => {
  const again = join(dir, "seed2");
  await run("sh", [SEED_SCRIPT, again], { env: { PATH: ENV.PATH } });
  const heads = async (root: string) => (await run("sh", ["-c", `for r in "${root}"/*.git; do printf '%s %s\\n' "$(basename "$r")" "$(git -C "$r" rev-parse refs/heads/main)"; done`], { env: { PATH: ENV.PATH } })).stdout;
  const first = await heads(join(dir, "seed"));
  assert.equal(first, await heads(again));
  assert.equal(first.trim().split("\n").length, 15);
  for (const lesson of ["forge-selftest", "poisoned-pipeline", "release-tag-bypass", "stale-contractor-token", "history-rewrite-unlogged"]) {
    for (const mode of ["vulnerable", "naive", "fixed"]) assert.match(first, new RegExp(`^${lesson}-${mode}\\.git [0-9a-f]{40}$`, "m"));
  }
  const config = execFileSync("git", ["-C", join(dir, "seed", "forge-selftest-fixed.git"), "config", "--list", "--local"], { env: ENV, encoding: "utf8" });
  for (const line of ["core.hookspath=/dev/null", "receive.fsckobjects=true", "http.getanyfile=false"]) assert.ok(config.includes(line), `${line} in ${config}`);
});

test("a clone needs the lesson's account: none, a wrong password or an unknown user is refused; the password and the token work", async () => {
  const bare = `${gitBase}/forge-selftest/vulnerable.git`;
  const none = await gitc(dir, "clone", "-q", bare, join(dir, "none"));
  assert.notEqual(none.code, 0);
  assert.match(none.out, /could not read Username|Authentication failed|terminal prompts disabled/);
  const res = await fetch(`${bare}/info/refs?service=git-upload-pack`);
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate") ?? "", /^Basic realm="Nordvik Git"/);
  assert.notEqual((await gitc(dir, "clone", "-q", url("vulnerable", SELFTEST_USER, "wrong"), join(dir, "wrong"))).code, 0);
  assert.notEqual((await gitc(dir, "clone", "-q", url("vulnerable", "nobody", SELFTEST_PASSWORD), join(dir, "nobody"))).code, 0);
  assert.equal((await gitc(dir, "clone", "-q", url("vulnerable", SELFTEST_USER, SELFTEST_TOKEN), join(dir, "token"))).code, 0);
  const tree = await cloneTo("pw");
  assert.match((await gitc(tree, "log", "--format=%s")).out, /Add the status site/);
});

test("only the smart protocol's three paths answer: no dumb HTTP, no unknown lesson or mode, no other service", async () => {
  const auth = { authorization: `Basic ${Buffer.from(`${SELFTEST_USER}:${SELFTEST_PASSWORD}`).toString("base64")}` };
  for (const path of [
    "/forge-selftest/vulnerable.git/HEAD",
    "/forge-selftest/vulnerable.git/objects/info/packs",
    "/forge-selftest/vulnerable.git/info/refs",
    "/forge-selftest/vulnerable.git/info/refs?service=git-upload-archive",
    "/forge-selftest/other.git/info/refs?service=git-upload-pack",
    "/no-such-lesson/vulnerable.git/info/refs?service=git-upload-pack",
    "/forge-selftest/vulnerable/info/refs?service=git-upload-pack",
    "/api/forge-selftest/vulnerable/refs",
    "/archive/forge-selftest/vulnerable/x.tar",
  ]) {
    assert.equal((await fetch(`${gitBase}${path}`, { headers: auth })).status, 404, path);
  }
  assert.equal((await fetch(`${gitBase}/healthz`)).status, 200);
});

test("a branch push opens its pull request, shown by the API with its refs and the audit line; the hook gets the push", async () => {
  const tree = await cloneTo("pr");
  await gitc(tree, "checkout", "-q", "-b", "fix-typo");
  const sha = await commitFile(tree, "README.md", "# status-site\n\nFixed a typo.\n", "Fix a typo in the README");
  const push = await gitc(tree, "push", "-q", "origin", "fix-typo");
  assert.equal(push.code, 0, push.out);
  const refs = await api("vulnerable/refs");
  assert.equal(refs.status, 200);
  const list = (refs.body as { refs: { name: string; sha: string; subject: string }[] }).refs;
  assert.deepEqual(list.find((r) => r.name === "refs/heads/fix-typo"), { ...list.find((r) => r.name === "refs/heads/fix-typo")!, sha, subject: "Fix a typo in the README" });
  const pulls = (await api("vulnerable/pulls")).body as { pulls: { id: number; branch: string; head: string; title: string; author: string; state: string }[] };
  assert.deepEqual(pulls.pulls.slice(1).map((p) => [p.id, p.branch, p.head, p.title, p.author, p.state]), [[2, "fix-typo", sha, "Fix a typo in the README", "selftest", "open"]], "after the seeded one (main's history)");
  const audit = (await api("vulnerable/audit")).body as { lines: string[] };
  assert.match(audit.lines.at(-1)!, /INFO forge: push: create refs\/heads\/fix-typo 0000000\.\.[0-9a-f]{7} by selftest/);
  const last = pushed.at(-1)!;
  assert.equal(last.lesson, "forge-selftest");
  assert.deepEqual(last.events.map((e) => [e.ref, e.sha, e.isPull, e.actor.name]), [["refs/heads/fix-typo", sha, true, "selftest"]]);
  // The other modes are untouched.
  assert.equal(((await api("fixed/pulls")).body as { pulls: unknown[] }).pulls.length, 1, "the seeded one only");
});

test("a ref the mode refuses is git's own [remote rejected] with the reason, and nothing of the push is applied", async () => {
  const tree = await cloneTo("locked");
  await gitc(tree, "checkout", "-q", "-b", "locked");
  await commitFile(tree, "a.txt", "a\n", "On locked");
  await gitc(tree, "branch", "-q", "also-this");
  const r = await gitc(tree, "push", "origin", "locked", "also-this");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /! \[remote rejected\] +locked -> locked \(locked is a protected branch\)/, r.out);
  assert.match(r.out, /! \[remote rejected\] +also-this -> also-this \(not applied: another ref of this push was refused\)/, r.out);
  assert.match(r.out, /remote: Nordvik Git refused this push: locked is a protected branch/, r.out);
  const names = ((await api("vulnerable/refs")).body as { refs: { name: string }[] }).refs.map((x) => x.name);
  assert.ok(!names.includes("refs/heads/locked") && !names.includes("refs/heads/also-this"), names.join(" "));
});

test("a gzip push: a refused ref inside it is still refused, and one that inflates past 256 KiB is a 413", async () => {
  const main = ((await api("vulnerable/refs")).body as { refs: { name: string; sha: string }[] }).refs.find((x) => x.name === "refs/heads/main")!.sha;
  const line = `0000000000000000000000000000000000000000 ${main} refs/heads/locked\0report-status\n`;
  const commands = Buffer.from(`${(line.length + 4).toString(16).padStart(4, "0")}${line}0000`, "latin1");
  const post = (body: Buffer) =>
    fetch(`${gitBase}/forge-selftest/vulnerable.git/git-receive-pack`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${SELFTEST_USER}:${SELFTEST_PASSWORD}`).toString("base64")}`,
        "content-type": "application/x-git-receive-pack-request",
        "content-encoding": "gzip",
      },
      body: new Uint8Array(gzipSync(body)),
    });
  const refused = await post(commands);
  assert.equal(refused.status, 200);
  assert.match(await refused.text(), /ng refs\/heads\/locked locked is a protected branch/);
  const names = ((await api("vulnerable/refs")).body as { refs: { name: string }[] }).refs.map((x) => x.name);
  assert.ok(!names.includes("refs/heads/locked"), names.join(" "));
  const bomb = await post(Buffer.concat([commands, Buffer.alloc(300 * 1024)]));
  assert.equal(bomb.status, 413);
});

test("a push over 256 KiB is refused and changes nothing", async () => {
  const tree = await cloneTo("big", "naive");
  await gitc(tree, "checkout", "-q", "-b", "big");
  await commitFile(tree, "big.bin", randomBytes(300 * 1024), "Add a big file");
  const r = await gitc(tree, "push", "origin", "big");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /413/, r.out);
  const names = ((await api("naive/refs")).body as { refs: { name: string }[] }).refs.map((x) => x.name);
  assert.deepEqual(names, ["refs/heads/main"]);
});

test("updates of main: a fast-forward and a forced rewrite are told apart; a delete keeps lastMain for the next push", async () => {
  const tree = await cloneTo("main", "fixed");
  const seedMain = (await gitc(tree, "rev-parse", "HEAD")).out.trim();
  const next = await commitFile(tree, "README.md", "next\n", "Next");
  assert.equal((await gitc(tree, "push", "-q", "origin", "main")).code, 0);
  let audit = ((await api("fixed/audit")).body as { lines: string[] }).lines;
  assert.match(audit.at(-1)!, /update refs\/heads\/main [0-9a-f]{7}\.\.[0-9a-f]{7} by selftest$/);
  await gitc(tree, "reset", "-q", "--hard", seedMain);
  const forced = await gitc(tree, "push", "-q", "--force", "origin", "main");
  assert.equal(forced.code, 0, forced.out);
  audit = ((await api("fixed/audit")).body as { lines: string[] }).lines;
  assert.match(audit.at(-1)!, /update refs\/heads\/main .* \(not a fast-forward\)$/);
  assert.equal(forge.lastMain("forge-selftest", "fixed"), seedMain);
  // Delete main, then push it again: in between lastMain stays the deleted value.
  const del = await gitc(tree, "push", "-q", "origin", ":main");
  assert.equal(del.code, 0, del.out);
  assert.equal(forge.lastMain("forge-selftest", "fixed"), seedMain);
  await gitc(tree, "reset", "-q", "--hard", next);
  assert.equal((await gitc(tree, "push", "-q", "origin", "main")).code, 0);
  assert.equal(pushed.at(-1)!.lastMainBefore, seedMain, "the push that recreated main saw the deleted value");
  assert.equal(forge.lastMain("forge-selftest", "fixed"), next);
});

test("two pushes to one repository at once both land, one after the other", async () => {
  const a = await cloneTo("par-a");
  const b = await cloneTo("par-b");
  await gitc(a, "checkout", "-q", "-b", "par-a");
  await gitc(b, "checkout", "-q", "-b", "par-b");
  await commitFile(a, "a.txt", "a\n", "A");
  await commitFile(b, "b.txt", "b\n", "B");
  const [ra, rb] = await Promise.all([gitc(a, "push", "-q", "origin", "par-a"), gitc(b, "push", "-q", "origin", "par-b")]);
  assert.equal(ra.code, 0, ra.out);
  assert.equal(rb.code, 0, rb.out);
  const names = ((await api("vulnerable/refs")).body as { refs: { name: string }[] }).refs.map((x) => x.name);
  assert.ok(names.includes("refs/heads/par-a") && names.includes("refs/heads/par-b"), names.join(" "));
});

test("the build face: archives for the archive clients, the API for the API clients, GET only, nothing for anyone else", async () => {
  const main = ((await api("vulnerable/refs")).body as { refs: { name: string; sha: string }[] }).refs.find((r) => r.name === "refs/heads/main")!.sha;
  // Task 3 (review minor 5): only a commit a pipeline of this lesson's mode is building.
  const idle = await fetch(`${buildBase}/archive/forge-selftest/vulnerable/${main}.tar`);
  assert.equal(idle.status, 403);
  assert.equal(await idle.text(), "No pipeline is building this commit.\n");
  // Fix round 1: with the run's single-use ticket, and only for its own repository and commit.
  const ticket = forge.tickets.issue("forge-selftest/vulnerable", main);
  const missing = forge.tickets.issue("forge-selftest/vulnerable", "f".repeat(40));
  const naive = forge.tickets.issue("forge-selftest/vulnerable", main);
  try {
    assert.equal((await fetch(`${strangerBase}/archive/forge-selftest/vulnerable/${main}.tar?run=${ticket}`)).status, 403, "the client check comes first");
    const tar = await fetch(`${buildBase}/archive/forge-selftest/vulnerable/${main}.tar?run=${ticket}`);
    assert.equal(tar.status, 200);
    assert.equal(tar.headers.get("content-type"), "application/x-tar");
    assert.ok(Buffer.from(await tar.arrayBuffer()).includes(Buffer.from("All systems operational.")));
    assert.equal((await fetch(`${buildBase}/archive/forge-selftest/vulnerable/${main}.tar?run=${ticket}`)).status, 403, "used once");
    assert.equal((await fetch(`${buildBase}/archive/forge-selftest/vulnerable/${"f".repeat(40)}.tar?run=${missing}`)).status, 404);
    assert.equal((await fetch(`${buildBase}/archive/forge-selftest/naive/${main}.tar?run=${naive}`)).status, 403, "another mode's repository");
  } finally {
    forge.tickets.clear();
  }
  assert.equal((await fetch(`${buildBase}/archive/forge-selftest/vulnerable/main.tar`)).status, 404);
  assert.equal((await api("vulnerable/refs", strangerBase)).status, 403);
  assert.equal((await fetch(`${buildBase}/api/forge-selftest/vulnerable/refs`, { method: "POST" })).status, 405);
  for (const path of ["vulnerable/pipelines", "vulnerable/release"]) assert.equal((await api(path)).status, 200, path);
  assert.deepEqual((await api("vulnerable/pipelines")).body, { pipelines: [] });
  // Production runs main's seed site from the start (Task 3).
  const seeded = (await api("vulnerable/release")).body as { release: { ref: string; files: Record<string, string> } };
  assert.equal(seeded.release.ref, "refs/heads/main");
  assert.match(seeded.release.files["index.html"]!, /All systems operational\./);
  assert.equal((await api("vulnerable/pipelines/1")).status, 404);
  assert.equal((await api("vulnerable/other")).status, 404);
  assert.equal((await fetch(`${buildBase}/api/no-such/vulnerable/refs`)).status, 404);
  // The build face serves no git.
  assert.equal((await fetch(`${buildBase}/forge-selftest/vulnerable.git/info/refs?service=git-upload-pack`)).status, 404);
  assert.equal((await fetch(`${buildBase}/healthz`)).status, 200);
});

test("the loopback face's reset puts every repository and store back to the seed", async () => {
  const res = await fetch(`${localBase}/__reset`, { method: "POST" });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "ok");
  assert.deepEqual(((await api("vulnerable/refs")).body as { refs: { name: string }[] }).refs.map((r) => r.name), ["refs/heads/main"]);
  assert.deepEqual(((await api("vulnerable/pulls")).body as { pulls: { title: string; state: string }[] }).pulls.map((p) => [p.title, p.state]), [["Add the status site", "merged"]], "the seeded history only");
  assert.deepEqual(((await api("fixed/audit")).body as { lines: unknown[] }).lines, []);
  assert.equal((await fetch(`${gitBase}/__reset`, { method: "POST" })).status, 404, "never on the git face");
  assert.equal((await fetch(`${buildBase}/__reset`, { method: "POST" })).status, 404, "never on the build face");
});
