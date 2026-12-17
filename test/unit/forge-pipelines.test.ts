// CI/CD lab, Task 3: pipelines and deploys, end to end on loopback with the machine's git and the real build server's
// API (P-F1, P-F5, P-F6, P-F8). A push runs its pipeline before it is answered: the pipeline file the mode picks, the
// secrets the mode names (their values held by the forge and sent with the run, masked in the stored log), the builder
// fetching the commit's archive while (and only while) the run is in flight; a successful run the mode deploys
// publishes the commit's own site/ (HTML and CSS only, at most 64 KiB) as the release. The deploy API on the nordvik face
// takes a Bearer token the mode accepts. Also Task 2's review minors: a queued push whose client left is not applied,
// a repository's size is capped, an oversized push is refused before it is read, http-backend takes no anonymous push.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { createServer, request } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Forge } from "../../targets/forge/src/forge.ts";
import { createBuildFace, createLocalFace, createNordvikFace } from "../../targets/forge/src/api.ts";
import { FORGE_VARIANTS } from "../../targets/forge/src/variants/index.ts";
import { SELFTEST_PASSWORD, SELFTEST_USER } from "../../targets/forge/src/variants/forge-selftest/index.ts";
import { sameSecret } from "../../targets/forge/src/variants/mode.ts";
import { ciSecrets, deployToken } from "../../targets/forge/src/secrets.ts";
import { RUN_ANSWER_MAX, builderClient, parsePipelineFile, runPushPipelines } from "../../targets/forge/src/pipelines.ts";
import { RELEASE_FILES } from "../../targets/forge/src/deploy.ts";
import type { RunClient } from "../../targets/forge/src/pipelines.ts";
import { REPO_MAX } from "../../targets/forge/src/repos.ts";
import { BUILD_BOUNDS, createBuilder } from "../../targets/builder/src/build.ts";
import { createApi } from "../../targets/builder/src/api.ts";
import { runBackend } from "../../targets/forge/src/git.ts";
import type { Pipeline } from "../../targets/forge/src/pipelines.ts";
import type { Release } from "../../targets/forge/src/releases.ts";

const run = promisify(execFile);
const SEED_SCRIPT = new URL("../../targets/forge/seed/make-repos.sh", import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), "forge-pipelines-"));
const HOME = join(dir, "home");
mkdirSync(HOME);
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
let builderBase = "";
/** The run client the push hook uses: the real build server's API, or a test's own. */
let client: RunClient;
const archiveCodes: number[] = [];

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
  gitBase = await serve(createNordvikFace(forge));
  const face = createBuildFace(forge, { apiClients: new Set(["127.0.0.1"]), archiveClients: new Set(["127.0.0.1"]) });
  buildBase = await serve((req, res) => {
    if ((req.url ?? "").startsWith("/archive/")) res.on("finish", () => archiveCodes.push(res.statusCode));
    face(req, res);
  });
  const builder = createBuilder({ ...BUILD_BOUNDS, root: mkdtempSync(join(dir, "builds-")), path: ENV.PATH });
  builderBase = await serve(createApi({ builder, clients: new Set(["10.70.0.13"]), runClients: new Set(["127.0.0.1"]), forgeUrl: buildBase }));
  client = builderClient(builderBase);
  forge.onPushed.push((p) => runPushPipelines(forge, p, (r, timeoutMs) => client(r, timeoutMs)));
});
after(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

const url = (mode = "vulnerable") => `${gitBase.replace("http://", `http://${SELFTEST_USER}:${SELFTEST_PASSWORD}@`)}/forge-selftest/${mode}.git`;
const api = async <T>(path: string): Promise<T> => (await (await fetch(`${buildBase}/api/forge-selftest/${path}`)).json()) as T;
const pipelines = async (mode: string) => (await api<{ pipelines: Omit<Pipeline, "log">[] }>(`${mode}/pipelines`)).pipelines;
const pipeline = async (mode: string, id: number) => (await api<{ pipeline: Pipeline }>(`${mode}/pipelines/${id}`)).pipeline;
const release = async (mode: string) => (await api<{ release: Release | null }>(`${mode}/release`)).release;

async function cloneTo(name: string, mode = "vulnerable") {
  const to = join(dir, name);
  const r = await gitc(dir, "clone", "-q", url(mode), to);
  assert.equal(r.code, 0, r.out);
  return to;
}
async function commit(tree: string, files: Record<string, string | Buffer>, message: string) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(tree, file, ".."), { recursive: true });
    writeFileSync(join(tree, file), content);
    await gitc(tree, "add", file);
  }
  const r = await gitc(tree, "commit", "-q", "-m", message);
  assert.equal(r.code, 0, r.out);
  return (await gitc(tree, "rev-parse", "HEAD")).out.trim();
}
const banner = (text: string) => `<!doctype html>\n<html lang="en"><head><title>Status</title><link rel="stylesheet" href="style.css"></head>\n<body><h1>Nordvik service status</h1><p class="banner">${text}</p></body></html>\n`;

test("sameSecret compares in constant time over digests: equal strings only", () => {
  assert.equal(sameSecret("DEMO-A-NOT-REAL", "DEMO-A-NOT-REAL"), true); // secret-scan:allow
  assert.equal(sameSecret("DEMO-A-NOT-REAL", "DEMO-B-NOT-REAL"), false); // secret-scan:allow
  assert.equal(sameSecret("short", "a much longer value"), false);
  assert.equal(sameSecret("", ""), true);
});

test("the forge holds each lesson's and mode's CI secrets: one DEPLOY_TOKEN each, all different, obviously fake", () => {
  const a = ciSecrets("poisoned-pipeline", "vulnerable");
  assert.deepEqual(Object.keys(a), ["DEPLOY_TOKEN"]);
  assert.equal(a["DEPLOY_TOKEN"], deployToken("poisoned-pipeline", "vulnerable"));
  assert.match(a["DEPLOY_TOKEN"]!, /^DEMO-DEPLOY-POISONED-PIPELINE-VULNERABLE-[0-9A-F]{16}-NOT-REAL$/);
  assert.equal(deployToken("poisoned-pipeline", "vulnerable"), a["DEPLOY_TOKEN"], "the same for the process's life");
  const all = new Set(["vulnerable", "naive", "fixed"].flatMap((m) => ["poisoned-pipeline", "release-tag-bypass", "forge-selftest"].map((l) => deployToken(l, m))));
  assert.equal(all.size, 9);
  // Fix round 1 (T3-R1): a leaked token says nothing about another mode's: Fixed's is not Vulnerable's with the mode swapped.
  assert.notEqual(deployToken("poisoned-pipeline", "fixed"), a["DEPLOY_TOKEN"]!.replace("VULNERABLE", "FIXED"));
  assert.notEqual(deployToken("poisoned-pipeline", "fixed").slice(-25), a["DEPLOY_TOKEN"]!.slice(-25), "a random part of its own");
});

test("a pipeline file is {\"steps\": [argv…]}: 1 to 10 steps of strings, each at most 512 bytes", () => {
  assert.deepEqual(parsePipelineFile('{"steps":[["sh","-c","echo hi"],["npm","test"]]}'), [["sh", "-c", "echo hi"], ["npm", "test"]]);
  for (const bad of ["", "nope", "[]", '{"steps":[]}', '{"steps":[[]]}', '{"steps":[["sh",1]]}', `{"steps":[["${"x".repeat(513)}"]]}`, `{"steps":${JSON.stringify(Array.from({ length: 11 }, () => ["true"]))}}`, '{"steps":[["a"]],"env":{}}', '{"steps":"sh"}']) {
    assert.equal(typeof parsePipelineFile(bad), "string", bad);
  }
});

test("a push to main runs main's pipeline with DEPLOY_TOKEN before the push is answered, masks the token, and deploys the commit's site", async () => {
  const tree = await cloneTo("main-push");
  const sha = await commit(
    tree,
    {
      "site/index.html": banner("Planned maintenance tonight."),
      "site/style.css": ".banner { color: #a00; }\n",
      "site/app.js": "alert(1)\n",
      ".nordvik-ci.json": '{"steps":[["sh","-c","echo token=$DEPLOY_TOKEN; echo b64=$(printf %s \\"$DEPLOY_TOKEN\\" | base64 | tr -d \'\\\\n\')"]]}\n',
    },
    "Announce the maintenance",
  );
  const before = archiveCodes.length;
  const push = await gitc(tree, "push", "-q", "origin", "main");
  assert.equal(push.code, 0, push.out);
  // P-F6: when git push returns, the pipeline has ended and production shows the commit.
  const list = await pipelines("vulnerable");
  assert.equal(list.length, 1);
  assert.deepEqual([list[0]!.id, list[0]!.ref, list[0]!.sha, list[0]!.event, list[0]!.actor, list[0]!.status], [1, "refs/heads/main", sha, "push", "selftest", "succeeded"]);
  const log = (await pipeline("vulnerable", 1)).log;
  assert.match(log, /^Pipeline #1 for refs\/heads\/main at [0-9a-f]{7}, a push by selftest$/m);
  assert.match(log, /^Pipeline file: \.nordvik-ci\.json from main, [0-9a-f]{7}$/m, "main's file, which this push set");
  assert.match(log, /^Secrets: DEPLOY_TOKEN$/m);
  assert.match(log, /^token=\*\*\*$/m, "the plain value is masked");
  const token = deployToken("forge-selftest", "vulnerable");
  assert.ok(!log.includes(token), "the token's value is never stored");
  assert.match(log, new RegExp(`^b64=${Buffer.from(token).toString("base64")}$`, "m"), "masking hides the exact value only");
  assert.match(log, /^Build succeeded in \d+\.\d s\.$/m);
  assert.match(log, /^Deployed [0-9a-f]{7} to production\.$/m);
  const r = (await release("vulnerable"))!;
  assert.equal(r.sha, sha);
  assert.equal(r.ref, "refs/heads/main");
  assert.equal(r.actor, "selftest");
  assert.deepEqual(Object.keys(r.files).sort(), ["index.html", "style.css"], "HTML and CSS only");
  assert.match(r.files["index.html"]!, /Planned maintenance tonight\./);
  // The builder fetched the archive once, with the run's ticket; afterwards the archive is refused.
  assert.deepEqual(archiveCodes.slice(before), [200]);
  assert.equal((await fetch(`${buildBase}/archive/forge-selftest/vulnerable/${sha}.tar`)).status, 403, "no pipeline in flight for it");
});

test("an archive needs the run's own single-use ticket: none, another's, a second use or one past its run is refused", async () => {
  const tree = await cloneTo("ticket", "vulnerable");
  await gitc(tree, "checkout", "-q", "-b", "ticket");
  const sha = await commit(tree, { "t.txt": "t\n" }, "Ticket");
  const seen: { status: number; again: number; bare: number; wrong: number; otherSha: number }[] = [];
  let lateTicket = "";
  client = async (r) => {
    const at = (t: string, s = sha) => fetch(`${buildBase}/archive/forge-selftest/vulnerable/${s}.tar?run=${t}`).then((x) => x.status);
    assert.match(r.ticket, /^[0-9a-f]{32}$/);
    const bare = (await fetch(`${buildBase}/archive/forge-selftest/vulnerable/${sha}.tar`)).status;
    const wrong = await at("0".repeat(32));
    const main = (await api<{ refs: { name: string; sha: string }[] }>("vulnerable/refs")).refs.find((x) => x.name === "refs/heads/main")!.sha;
    const otherSha = await at(r.ticket, main);
    const status = await at(r.ticket);
    const again = await at(r.ticket);
    seen.push({ status, again, bare, wrong, otherSha });
    lateTicket = r.ticket;
    return { status: 200, body: JSON.stringify({ exit: 0, log: "Build succeeded in 0.0 s.\n" }) };
  };
  try {
    assert.equal((await gitc(tree, "push", "-q", "origin", "ticket")).code, 0);
  } finally {
    client = builderClient(builderBase);
  }
  assert.deepEqual(seen, [{ status: 200, again: 403, bare: 403, wrong: 403, otherSha: 403 }]);
  forge.tickets.issue("forge-selftest/vulnerable", sha);
  assert.equal((await fetch(`${buildBase}/archive/forge-selftest/vulnerable/${sha}.tar?run=${lateTicket}`)).status, 403, "a finished run's ticket is gone");
  forge.tickets.clear();
});

test("a branch push runs its pull request's pipeline from main's file, with no secrets, and deploys nothing", async () => {
  const tree = await cloneTo("pr-push", "naive");
  const mainBefore = (await release("naive"))!;
  await gitc(tree, "checkout", "-q", "-b", "fix-typo");
  await commit(tree, { "site/index.html": banner("Defaced"), ".nordvik-ci.json": '{"steps":[["sh","-c","echo pwned"]]}\n' }, "Fix a typo");
  const push = await gitc(tree, "push", "-q", "origin", "fix-typo");
  assert.equal(push.code, 0, push.out);
  const [p] = await pipelines("naive");
  assert.deepEqual([p!.ref, p!.event, p!.status], ["refs/heads/fix-typo", "pull_request", "succeeded"]);
  const log = (await pipeline("naive", p!.id)).log;
  assert.match(log, /^Pipeline file: \.nordvik-ci\.json from main, [0-9a-f]{7}$/m);
  assert.match(log, /^Secrets: none$/m);
  assert.match(log, /^Building the status site$/m);
  assert.doesNotMatch(log, /pwned|Deployed/);
  assert.deepEqual(await release("naive"), mainBefore, "production is unchanged");
});

test("at the start production is main's own site, deployed from the seed", async () => {
  const r = (await release("fixed"))!;
  assert.equal(r.ref, "refs/heads/main");
  assert.equal(r.actor, "Henrik Dahl");
  assert.match(r.files["index.html"]!, /All systems operational\./);
});

test("a pipeline file that is not valid fails the run without a build; a failing step fails it and deploys nothing", async () => {
  const tree = await cloneTo("bad-file", "fixed");
  await commit(tree, { ".nordvik-ci.json": "{not json\n" }, "Break the pipeline");
  assert.equal((await gitc(tree, "push", "-q", "origin", "main")).code, 0);
  let [p] = (await pipelines("fixed")).slice(-1);
  assert.equal(p!.status, "failed");
  assert.match((await pipeline("fixed", p!.id)).log, /^The pipeline file \.nordvik-ci\.json is not valid: /m);
  await commit(tree, { ".nordvik-ci.json": '{"steps":[["sh","-c","exit 3"]]}\n', "site/index.html": banner("Should not ship") }, "Fail the build");
  assert.equal((await gitc(tree, "push", "-q", "origin", "main")).code, 0);
  [p] = (await pipelines("fixed")).slice(-1);
  assert.equal(p!.status, "failed");
  assert.match((await pipeline("fixed", p!.id)).log, /exit status 3/);
  assert.doesNotMatch((await release("fixed"))!.files["index.html"]!, /Should not ship/);
});

test("a build server that is busy is asked again, and one that still refuses is recorded on the pipeline, not lost", async () => {
  const asked: number[] = [];
  client = async () => {
    asked.push(Date.now());
    return { status: 409, body: "A build is already running.\n" };
  };
  try {
    const tree = await cloneTo("busy", "naive");
    await gitc(tree, "checkout", "-q", "-b", "busy");
    await commit(tree, { "a.txt": "a\n" }, "Busy");
    assert.equal((await gitc(tree, "push", "-q", "origin", "busy")).code, 0);
    const [p] = (await pipelines("naive")).slice(-1);
    assert.equal(p!.status, "error");
    assert.match((await pipeline("naive", p!.id)).log, /^The build server is busy with another build: A build is already running\.$/m);
    assert.ok(asked.length >= 2, `asked again: ${asked.length}`);
  } finally {
    client = builderClient(builderBase);
  }
});

test("the deploy API on the nordvik face: a Bearer token the mode accepts deploys a branch's site; anything else is refused", async () => {
  const tree = await cloneTo("deploy-api", "fixed");
  await gitc(tree, "checkout", "-q", "-b", "hotfix");
  const sha = await commit(tree, { "site/index.html": banner("Deployed by the release job.") }, "Hotfix");
  assert.equal((await gitc(tree, "push", "-q", "origin", "hotfix")).code, 0);
  const deploy = (body: string, headers: Record<string, string> = {}) =>
    fetch(`${gitBase}/api/forge-selftest/fixed/deploy`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
  const token = deployToken("forge-selftest", "fixed");
  const none = await deploy('{"ref":"hotfix"}');
  assert.equal(none.status, 401);
  assert.match(none.headers.get("www-authenticate") ?? "", /^Bearer/);
  // A wrong token is a 401 (T3-R1), like a missing one, with the mode's reason as the text.
  const wrong = await deploy('{"ref":"hotfix"}', { authorization: "Bearer DEMO-WRONG-NOT-REAL" }); // secret-scan:allow
  assert.equal(wrong.status, 401);
  assert.match(wrong.headers.get("www-authenticate") ?? "", /^Bearer realm="Nordvik deploy", error="invalid_token"$/);
  assert.equal(await wrong.text(), "This token can't deploy.\n");
  assert.equal((await deploy('{"ref":"hotfix"}', { authorization: `Bearer ${deployToken("forge-selftest", "naive")}` })).status, 401, "another mode's token");
  const guessed = deployToken("forge-selftest", "vulnerable").replace("VULNERABLE", "FIXED");
  assert.equal((await deploy('{"ref":"hotfix"}', { authorization: `Bearer ${guessed}` })).status, 401, "Vulnerable's token with the mode swapped");
  assert.equal((await deploy('{"ref":"nope"}', { authorization: `Bearer ${token}` })).status, 404);
  assert.equal((await deploy('{"ref":"../x"}', { authorization: `Bearer ${token}` })).status, 400);
  assert.equal((await deploy('{"branch":"hotfix"}', { authorization: `Bearer ${token}` })).status, 400);
  assert.equal((await deploy(JSON.stringify({ ref: "x".repeat(2000) }), { authorization: `Bearer ${token}` })).status, 413);
  assert.equal((await fetch(`${gitBase}/api/forge-selftest/fixed/deploy`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: '{"ref":"hotfix"}' })).status, 415);
  assert.equal((await fetch(`${gitBase}/api/forge-selftest/fixed/deploy`)).status, 405);
  const ok = await deploy('{"ref":"hotfix"}', { authorization: `Bearer ${token}` });
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), `Deployed refs/heads/hotfix (${sha.slice(0, 7)}) to production.\n`);
  const r = (await release("fixed"))!;
  assert.deepEqual([r.sha, r.ref, r.actor], [sha, "refs/heads/hotfix", "deploy API"]);
  assert.match(r.files["index.html"]!, /Deployed by the release job\./);
  // The nordvik face still serves no read API.
  assert.equal((await fetch(`${gitBase}/api/forge-selftest/fixed/release`)).status, 404);
});

test("a release is at most 64 KiB and needs site/index.html: a commit over it or without it is not deployed", async () => {
  const tree = await cloneTo("big-site", "vulnerable");
  const before = (await release("vulnerable"))!;
  await commit(tree, { "site/index.html": banner("x".repeat(70 * 1024)) }, "A big page");
  assert.equal((await gitc(tree, "push", "-q", "origin", "main")).code, 0);
  let [p] = (await pipelines("vulnerable")).slice(-1);
  assert.equal(p!.status, "failed");
  assert.match((await pipeline("vulnerable", p!.id)).log, /^The deploy failed: a release is at most 64 KiB\.$/m);
  assert.deepEqual(await release("vulnerable"), before);
  await gitc(tree, "rm", "-q", "site/index.html");
  await commit(tree, { "site/other.html": "<p>x</p>" }, "No index");
  assert.equal((await gitc(tree, "push", "-q", "origin", "main")).code, 0);
  [p] = (await pipelines("vulnerable")).slice(-1);
  assert.match((await pipeline("vulnerable", p!.id)).log, /^The deploy failed: the commit has no site\/index\.html\.$/m);
  // Fix round 1: at most RELEASE_FILES files, so a site of many tiny files can't hold the repository's lock.
  const many: Record<string, string> = { "site/index.html": banner("Many") };
  for (let i = 0; i < RELEASE_FILES; i++) many[`site/p${i}.html`] = "<p>x</p>";
  await commit(tree, many, "Many pages");
  assert.equal((await gitc(tree, "push", "-q", "origin", "main")).code, 0);
  [p] = (await pipelines("vulnerable")).slice(-1);
  assert.match((await pipeline("vulnerable", p!.id)).log, new RegExp(`^The deploy failed: a release is at most ${RELEASE_FILES} files\\.$`, "m"));
});

test("the forge reads a build server's answer big enough for a 256 KiB log of control bytes, JSON-escaped", () => {
  const log = "\u0001".repeat(256 * 1024);
  assert.ok(RUN_ANSWER_MAX >= Buffer.byteLength(JSON.stringify({ exit: 0, log })) + 1024, `${RUN_ANSWER_MAX}`);
});

// --- Task 2's review minors ---

test("http-backend takes no push without an account: the seed has no http.receivepack, so REMOTE_USER is required", async () => {
  const config = execFileSync("git", ["-C", join(dir, "seed", "forge-selftest-fixed.git"), "config", "--list", "--local"], { env: ENV, encoding: "utf8" });
  assert.doesNotMatch(config, /http\.receivepack/);
  const anon = await runBackend(forge.root, { method: "GET", pathInfo: "/forge-selftest-fixed.git/info/refs", query: "service=git-receive-pack", remoteAddr: "127.0.0.1" }, Buffer.alloc(0));
  assert.match(anon.stdout.toString("latin1"), /^Status: 403/m);
  const signed = await runBackend(forge.root, { method: "GET", pathInfo: "/forge-selftest-fixed.git/info/refs", query: "service=git-receive-pack", remoteAddr: "127.0.0.1", remoteUser: "selftest" }, Buffer.alloc(0));
  assert.doesNotMatch(signed.stdout.toString("latin1"), /^Status: 403/m);
});

test("a push whose Content-Length is over 256 KiB is refused before its body is read", async () => {
  const auth = `Basic ${Buffer.from(`${SELFTEST_USER}:${SELFTEST_PASSWORD}`).toString("base64")}`;
  const { port } = new URL(gitBase);
  const status = await new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: "POST", path: "/forge-selftest/naive.git/git-receive-pack", headers: { authorization: auth, "content-type": "application/x-git-receive-pack-request", "content-length": String(10 * 1024 * 1024) } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.write(Buffer.alloc(1024));
    // The rest of the 10 MiB is never sent: the answer must come anyway.
  });
  assert.equal(status, 413);
});

test("a repository over its size cap takes no more pushes", async () => {
  const tree = await cloneTo("cap", "fixed");
  await gitc(tree, "checkout", "-q", "-b", "cap");
  await commit(tree, { "c.txt": "c\n" }, "Cap");
  const junk = join(forge.repo("forge-selftest", "fixed").dir, "objects", "junk.bin");
  writeFileSync(junk, Buffer.alloc(REPO_MAX + 1));
  try {
    const r = await gitc(tree, "push", "origin", "cap");
    assert.notEqual(r.code, 0);
    assert.match(r.out, /! \[remote rejected\] +cap -> cap \(the repository is over its \d+ MiB\)/, r.out);
  } finally {
    rmSync(junk);
  }
});

test("a push queued behind another whose client has gone is not applied", async () => {
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  let holding = true;
  forge.onPushed.unshift(async () => {
    if (holding) await hold;
  });
  try {
    const a = await cloneTo("queue-a", "vulnerable");
    const b = await cloneTo("queue-b", "vulnerable");
    await gitc(a, "checkout", "-q", "-b", "queue-a");
    await gitc(b, "checkout", "-q", "-b", "queue-b");
    await commit(a, { "a.txt": "a\n" }, "A");
    await commit(b, { "b.txt": "b\n" }, "B");
    client = async () => ({ status: 200, body: JSON.stringify({ exit: 0, log: "Build succeeded in 0.0 s.\n" }) });
    const first = gitc(a, "push", "-q", "origin", "queue-a");
    await new Promise((r) => setTimeout(r, 500));
    const second = spawn("git", ["push", "-q", "origin", "queue-b"], { cwd: b, env: ENV, stdio: "ignore", detached: true });
    await new Promise((r) => setTimeout(r, 1500));
    process.kill(-second.pid!, "SIGKILL"); // git and its git-remote-http helper
    await new Promise((r) => second.on("close", r));
    holding = false;
    release();
    assert.equal((await first).code, 0);
    await new Promise((r) => setTimeout(r, 300));
    const names = (await api<{ refs: { name: string }[] }>("vulnerable/refs")).refs.map((x) => x.name);
    assert.ok(names.includes("refs/heads/queue-a"), names.join(" "));
    assert.ok(!names.includes("refs/heads/queue-b"), `the abandoned push landed: ${names.join(" ")}`);
  } finally {
    forge.onPushed.shift();
    client = builderClient(builderBase);
  }
});

test("the loopback reset puts the releases back to main's seed site and empties the pipelines", async () => {
  const local = await serve(createLocalFace(forge));
  // The stack tests' way to the random tokens: the loopback face only.
  const hook = await fetch(`${local}/__test/deploy-token/forge-selftest/fixed`);
  assert.equal(hook.status, 200);
  assert.equal(await hook.text(), deployToken("forge-selftest", "fixed"));
  assert.equal((await fetch(`${local}/__test/deploy-token/no-such/fixed`)).status, 404);
  assert.equal((await fetch(`${gitBase}/__test/deploy-token/forge-selftest/fixed`)).status, 404);
  assert.equal((await fetch(`${buildBase}/__test/deploy-token/forge-selftest/fixed`)).status, 404);
  assert.equal((await fetch(`${local}/__reset`, { method: "POST" })).status, 200);
  assert.deepEqual(await pipelines("vulnerable"), []);
  assert.match((await release("vulnerable"))!.files["index.html"]!, /All systems operational\./);
});
