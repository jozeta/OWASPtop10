// CI/CD lab, the forge's final review fixes: the bounds that keep one forge serving every lesson however its public
// accounts are used (security review M1, L1, L2), the push's time under the stage's wait (final review Minor 3), the
// seeded pull requests (Minor 2), and the code review's nits (the deploy API's token before its refs, a pipeline that
// never throws, git's probe POST, plain side-band's packet size, gzip answers, x-gzip).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { promisify } from "node:util";
import { Forge } from "../../targets/forge/src/forge.ts";
import { createBuildFace, createNordvikFace } from "../../targets/forge/src/api.ts";
import { FORGE_VARIANTS } from "../../targets/forge/src/variants/index.ts";
import { SELFTEST_PASSWORD, SELFTEST_USER } from "../../targets/forge/src/variants/forge-selftest/index.ts";
import { GIT_CONFIG, GIT_RUNNING_MAX, GIT_WAITING_MAX, GitSlots, PUSH_MAX, gitSlots, pkt, reportRefusal } from "../../targets/forge/src/git.ts";
import { MAX_PIPELINES, PIPELINE_LOG_MAX, PIPELINE_STORE_MAX, PUSH_BUDGET_MS, PipelineStore, RUN_RESERVE_MS, runPipeline, runPushPipelines } from "../../targets/forge/src/pipelines.ts";
import type { RunClient } from "../../targets/forge/src/pipelines.ts";
import { MAX_PULLS } from "../../targets/forge/src/pulls.ts";
import { RELEASE_MAX } from "../../targets/forge/src/releases.ts";
import { LINE_MAX, MAX_ALERTS, MAX_LINES } from "../../targets/forge/src/audit.ts";
import { FORGE_DISK_MAX, REPO_MAX } from "../../targets/forge/src/repos.ts";
import { BUILD_BOUNDS } from "../../targets/builder/src/build.ts";
import { ZERO_SHA } from "../../targets/forge/src/variants/mode.ts";
import type { ForgeMode, PushEvent } from "../../targets/forge/src/variants/mode.ts";

const run = promisify(execFile);
const ROOT = new URL("../../", import.meta.url);
const SEED_SCRIPT = new URL("targets/forge/seed/make-repos.sh", ROOT).pathname;
const dir = mkdtempSync(join(tmpdir(), "forge-bounds-"));
const HOME = join(dir, "home");
execFileSync("mkdir", ["-p", HOME]);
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
  buildBase = await serve(createBuildFace(forge, { apiClients: new Set(["127.0.0.1"]), archiveClients: new Set(["127.0.0.1"]) }));
});
after(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

const AUTH = `Basic ${Buffer.from(`${SELFTEST_USER}:${SELFTEST_PASSWORD}`).toString("base64")}`;
const url = (mode: string) => `${gitBase.replace("http://", `http://${SELFTEST_USER}:${SELFTEST_PASSWORD}@`)}/forge-selftest/${mode}.git`;
const api = async (lesson: string, mode: string, what: string) => (await (await fetch(`${buildBase}/api/${lesson}/${mode}/${what}`)).json()) as Record<string, unknown>;
const refNames = async (mode: string) => ((await api("forge-selftest", mode, "refs")).refs as { name: string }[]).map((r) => r.name);
const mainOf = async (mode: string) => ((await api("forge-selftest", mode, "refs")).refs as { name: string; sha: string }[]).find((r) => r.name === "refs/heads/main")!.sha;

async function cloneTo(name: string, mode: string) {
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
}
const receivePack = (mode: string, body: Buffer, headers: Record<string, string> = {}) =>
  fetch(`${gitBase}/forge-selftest/${mode}.git/git-receive-pack`, {
    method: "POST",
    headers: { authorization: AUTH, "content-type": "application/x-git-receive-pack-request", ...headers },
    body: new Uint8Array(body),
  });
const lockedCommand = (sha: string) => Buffer.concat([pkt(`${ZERO_SHA} ${sha} refs/heads/locked\0report-status\n`), Buffer.from("0000")]);

/** A size in a compose service's settings (`192m`, `size=64m`) in bytes. */
const bytesOf = (s: string) => Number(/^(\d+)m$/.exec(s)![1]) * 1024 * 1024;
const compose = readFileSync(new URL("docker-compose.yml", ROOT), "utf8");
const forgeService = compose.slice(compose.indexOf("\n  forge:\n"), compose.indexOf("healthcheck:", compose.indexOf("\n  forge:\n")));

// ---- M1: memory --------------------------------------------------------------------------------------------------

test("M1: the pipeline logs share one byte budget across every repository, the oldest run dropped first", () => {
  assert.equal(PIPELINE_STORE_MAX, 16 * 1024 * 1024);
  const store = new PipelineStore();
  const keys = Array.from({ length: 15 }, (_, i) => `lesson-${i}/vulnerable`);
  // A non-Latin-1 character makes V8 hold the log as two bytes a character: the budget is counted in UTF-8 bytes.
  const log = `✓${"a".repeat(PIPELINE_LOG_MAX - 10)}`;
  const started: [string, number][] = [];
  for (let round = 0; round < 10; round++) {
    for (const k of keys) {
      const p = store.start(k, { ref: "refs/heads/main", sha: "a".repeat(40), event: "push", actor: "x" });
      store.finish(k, p.id, "succeeded", log);
      started.push([k, p.id]);
    }
  }
  const kept = keys.flatMap((k) => store.list(k).map((p) => Buffer.byteLength(store.get(k, p.id)!.log)));
  const total = kept.reduce((a, b) => a + b, 0);
  assert.ok(total <= PIPELINE_STORE_MAX, `${total} bytes kept`);
  assert.equal(store.bytes(), total, "the store counts what it keeps");
  assert.ok(total > PIPELINE_STORE_MAX - 2 * PIPELINE_LOG_MAX, "it keeps up to the budget");
  const [oldKey, oldId] = started[0]!;
  assert.equal(store.get(oldKey, oldId), undefined, "the oldest run went first");
  const [newKey, newId] = started.at(-1)!;
  assert.ok(store.get(newKey, newId), "the newest is kept");
  store.clear();
  assert.equal(store.bytes(), 0);
});

test("M1: the forge's in-memory stores, held as two-byte strings at worst, fit in half its memory limit", () => {
  const limit = bytesOf(/mem_limit: (\S+)/.exec(forgeService)![1]!);
  assert.equal(limit, 192 * 1024 * 1024);
  const keys = Object.keys(FORGE_VARIANTS).length * 3;
  const pulls = keys * MAX_PULLS * 1024; // a pull request is under 1 KiB (a 200-character title, a branch, a sha)
  const releases = keys * RELEASE_MAX;
  const audit = keys * (MAX_LINES + MAX_ALERTS) * LINE_MAX;
  const worst = 2 * (PIPELINE_STORE_MAX + pulls + releases + audit);
  assert.ok(worst <= limit / 2, `${(worst / 1024 / 1024).toFixed(1)} MiB of ${limit / 1024 / 1024} MiB`);
  assert.ok(MAX_PIPELINES * PIPELINE_LOG_MAX * keys > PIPELINE_STORE_MAX, "the shared budget, not the per-repository one, is what binds");
});

// ---- L1: git processes -------------------------------------------------------------------------------------------

test("L1: every git process runs with one pack thread", () => {
  const at = GIT_CONFIG.indexOf("pack.threads=1");
  assert.ok(at > 0 && GIT_CONFIG[at - 1] === "-c", GIT_CONFIG.join(" "));
});

test("L1: GitSlots runs at most its limit at once; requests wait in a short line, then are refused; plain commands always wait", async () => {
  assert.deepEqual([GIT_RUNNING_MAX, GIT_WAITING_MAX], [6, 16]);
  const slots = new GitSlots(2, 1);
  const a = await slots.acquire(true);
  const b = await slots.acquire(true);
  assert.ok(a && b);
  let cGot = false;
  const c = slots.acquire(true).then((r) => ((cGot = true), r));
  assert.equal(await slots.acquire(true), null, "the line is full: refused");
  let dGot = false;
  const d = slots.acquire(false).then((r) => ((dGot = true), r));
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([cGot, dGot], [false, false]);
  a();
  const cr = await c;
  assert.ok(cr);
  assert.equal(dGot, false);
  b();
  const dr = await d;
  assert.ok(dr);
  cr();
  dr();
  assert.deepEqual(slots.counts(), { running: 0, waiting: 0 });
});

test("L1: while every git slot and the line are taken, a clone is answered 503 at once", async () => {
  const held: (() => void)[] = [];
  const queued: Promise<(() => void) | null>[] = [];
  for (let i = 0; i < GIT_RUNNING_MAX; i++) held.push((await gitSlots.acquire(true))!);
  for (let i = 0; i < GIT_WAITING_MAX; i++) queued.push(gitSlots.acquire(true));
  try {
    const res = await fetch(`${gitBase}/forge-selftest/vulnerable.git/info/refs?service=git-upload-pack`, { headers: { authorization: AUTH } });
    assert.equal(res.status, 503);
    assert.equal(await res.text(), "Nordvik Git is busy. Try again in a moment.\n");
  } finally {
    for (const r of held) r();
    for (const q of queued) (await q)?.();
  }
  const ok = await fetch(`${gitBase}/forge-selftest/vulnerable.git/info/refs?service=git-upload-pack`, { headers: { authorization: AUTH } });
  assert.equal(ok.status, 200);
});

// ---- L2: disk ----------------------------------------------------------------------------------------------------

test("L2: the forge's repositories share one disk budget under its tmpfs, and the per-repository cap stays inside it", () => {
  const tmpfs = bytesOf(/size=(\d+m)/.exec(forgeService)![1]!);
  assert.equal(tmpfs, 64 * 1024 * 1024);
  const keys = Object.keys(FORGE_VARIANTS).length * 3;
  assert.equal(FORGE_DISK_MAX, 40 * 1024 * 1024);
  // Pushes to different repositories run side by side, each checked before its own pack lands: at most one push each
  // over the budget, and room for git's own scratch files.
  assert.ok(FORGE_DISK_MAX + keys * PUSH_MAX + 16 * 1024 * 1024 <= tmpfs, "the budget fits the tmpfs");
  assert.ok(REPO_MAX + PUSH_MAX <= FORGE_DISK_MAX, "one repository can reach its own cap");
});

test("L2: a push that would take the forge's repositories past its disk budget is refused, and nothing is applied", async () => {
  const small = new Forge({ root: join(dir, "small-repos"), seedRoot: join(dir, "seed"), variants: FORGE_VARIANTS, diskMax: 1 });
  await small.start();
  const base = await serve(createNordvikFace(small));
  const tree = join(dir, "full");
  assert.equal((await gitc(dir, "clone", "-q", `${base.replace("http://", `http://${SELFTEST_USER}:${SELFTEST_PASSWORD}@`)}/forge-selftest/naive.git`, tree)).code, 0);
  await gitc(tree, "checkout", "-q", "-b", "fill");
  await commitFile(tree, "fill.bin", randomBytes(64 * 1024), "Fill the disk");
  const r = await gitc(tree, "push", "origin", "fill");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /\[remote rejected\] fill -> fill \(Nordvik Git is full: its repositories would pass \S+ MiB in all\)/, r.out);
});

// ---- Minor 3: a push's time --------------------------------------------------------------------------------------

test("Minor 3: a push and its pipelines end within 80 s, under the stage's 90 s wait, and a build is only started with time for all of it", () => {
  assert.equal(PUSH_BUDGET_MS, 80_000);
  const keys = readFileSync(new URL("attacker/keys.py", ROOT), "utf8");
  const waitS = Number(/^WAIT_S = (\d+)/m.exec(keys)![1]);
  assert.ok(PUSH_BUDGET_MS + 5_000 <= waitS * 1000, `keys.py waits ${waitS} s`);
  // The builder's whole run: its archive fetch (5 s) and the build itself.
  assert.ok(RUN_RESERVE_MS >= BUILD_BOUNDS.limitMs + 5_000, `${RUN_RESERVE_MS} ms`);
  assert.ok(RUN_RESERVE_MS < PUSH_BUDGET_MS);
});

const event = (mode = "naive"): PushEvent => ({ lesson: "forge-selftest", mode: mode as "naive", actor: { name: "selftest", via: "password" }, ref: "refs/heads/t", sha: "a".repeat(40), isPull: true });

test("Minor 3: a pipeline with no time left for a build never asks the builder, and says why", async () => {
  let asked = 0;
  const client: RunClient = async () => {
    asked++;
    return { status: 200, body: JSON.stringify({ exit: 0, log: "" }) };
  };
  const main = await mainOf("naive");
  const ev = { ...event(), sha: main };
  await runPipeline(forge, ev, forge.context("forge-selftest", "naive", ev.actor), client, Date.now() + RUN_RESERVE_MS - 1_000);
  assert.equal(asked, 0);
  const runs = forge.pipelines.list("forge-selftest/naive");
  const last = forge.pipelines.get("forge-selftest/naive", runs.at(-1)!.id)!;
  assert.equal(last.status, "error");
  assert.match(last.log, /^Nordvik Git ran out of time for this push; push refs\/heads\/t on its own\.$/m);
});

test("Minor 3: a busy builder is asked again only while a whole build still fits before the push's deadline", async () => {
  const asked: number[] = [];
  const client: RunClient = async () => {
    asked.push(Date.now());
    return { status: 409, body: "A build is already running.\n" };
  };
  const main = await mainOf("naive");
  const ev = { ...event(), sha: main };
  const t0 = Date.now();
  await runPipeline(forge, ev, forge.context("forge-selftest", "naive", ev.actor), client, t0 + RUN_RESERVE_MS + 2_500);
  assert.ok(asked.length >= 2 && asked.length <= 4, `asked ${asked.length} times`);
  assert.ok(Date.now() - t0 < 4_000, `${Date.now() - t0} ms`);
});

// ---- Code review nit 2: a pipeline never throws ------------------------------------------------------------------

test("nit 2: runPipeline never throws: a mode that throws is recorded as an error pipeline", async () => {
  const throwing = { ...FORGE_VARIANTS["forge-selftest"]!.naive, pipelineFor: () => Promise.reject(new Error("boom")) } as ForgeMode;
  const fake = Object.create(forge) as Forge;
  fake.policy = () => throwing;
  const ev = event();
  const before = forge.pipelines.list("forge-selftest/naive").length;
  await runPushPipelines(fake, { lesson: "forge-selftest", mode: "naive", actor: ev.actor, updates: [], events: [ev], lastMainBefore: null, ctx: forge.context("forge-selftest", "naive", ev.actor) }, async () => ({ status: 0, body: "" }));
  const runs = forge.pipelines.list("forge-selftest/naive");
  assert.equal(runs.length, before + 1);
  const last = forge.pipelines.get("forge-selftest/naive", runs.at(-1)!.id)!;
  assert.equal(last.status, "error");
  assert.match(last.log, /The pipeline could not run\./);
});

// ---- Code review nit 1: the deploy API checks the token first ----------------------------------------------------

test("nit 1: the deploy API refuses a wrong token before it looks at the refs: no 404 tells which refs exist", async () => {
  const deploy = (ref: string, token: string) =>
    fetch(`${gitBase}/api/forge-selftest/fixed/deploy`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ ref }) });
  const missing = await deploy("no-such-branch", "DEMO-WRONG-NOT-REAL"); // secret-scan:allow
  assert.equal(missing.status, 401);
  const existing = await deploy("main", "DEMO-WRONG-NOT-REAL"); // secret-scan:allow
  assert.equal(existing.status, 401);
  assert.equal(await missing.text(), await existing.text());
});

// ---- Code review nit 3: git's probe ------------------------------------------------------------------------------

test("nit 3: git's flush-only probe POST is answered, so a push over 1 MiB gets the size refusal", async () => {
  const probe = await receivePack("vulnerable", Buffer.from("0000"));
  assert.equal(probe.status, 200);
  assert.equal(probe.headers.get("content-type"), "application/x-git-receive-pack-result");
  const tree = await cloneTo("probe", "vulnerable");
  await gitc(tree, "checkout", "-q", "-b", "huge");
  await commitFile(tree, "huge.bin", randomBytes(1200 * 1024), "A file over git's post buffer");
  const r = await gitc(tree, "push", "origin", "huge");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /HTTP 413/, r.out);
  assert.ok(!(await refNames("vulnerable")).includes("refs/heads/huge"));
});

// ---- Code review nit 4: plain side-band --------------------------------------------------------------------------

test("nit 4: a refusal in plain side-band keeps every packet within its 1000 bytes; side-band-64k may use 65520", () => {
  const commands = Array.from({ length: 20 }, (_, i) => ({ ref: `refs/heads/${String(i).padStart(2, "0")}${"x".repeat(95)}`, old: ZERO_SHA, new: "a".repeat(40), kind: "create" as const }));
  const reasons = new Map(commands.map((c) => [c.ref, "r".repeat(200)]));
  const sizes = (b: Buffer) => {
    const out: number[] = [];
    for (let at = 0; at < b.length; ) {
      const len = parseInt(b.subarray(at, at + 4).toString("ascii"), 16);
      out.push(len);
      at += len === 0 ? 4 : len;
    }
    return out;
  };
  const plain = sizes(reportRefusal(commands, reasons, { sideband: "side-band", message: "refused" }));
  assert.ok(plain.length > 3 && plain.every((n) => n <= 1000), plain.join(","));
  const big = sizes(reportRefusal(commands, reasons, { sideband: "side-band-64k", message: "refused" }));
  assert.equal(big.length, 3, "message, report, flush");
});

// ---- Code review nits 5 and 6: gzip ------------------------------------------------------------------------------

test("nits 5, 6: a corrupt gzip push is a 400, one too big a 413, and x-gzip is gzip", async () => {
  const main = await mainOf("vulnerable");
  const corrupt = await receivePack("vulnerable", Buffer.from("not gzip at all"), { "content-encoding": "gzip" });
  assert.equal(corrupt.status, 400);
  assert.equal(await corrupt.text(), "Nordvik Git could not read this push: its gzip is not valid.\n");
  const big = await receivePack("vulnerable", gzipSync(Buffer.concat([lockedCommand(main), Buffer.alloc(300 * 1024)])), { "content-encoding": "gzip" });
  assert.equal(big.status, 413);
  const xgzip = await receivePack("vulnerable", gzipSync(lockedCommand(main)), { "content-encoding": "x-gzip" });
  assert.equal(xgzip.status, 200);
  assert.match(await xgzip.text(), /ng refs\/heads\/locked locked is a protected branch/);
  const fetchX = await fetch(`${gitBase}/forge-selftest/vulnerable.git/git-upload-pack`, {
    method: "POST",
    headers: { authorization: AUTH, "content-type": "application/x-git-upload-pack-request", "content-encoding": "x-gzip" },
    body: new Uint8Array(gzipSync(Buffer.concat([pkt(`want ${main}\n`), Buffer.from("0000"), pkt("done\n")]))),
  });
  assert.equal(fetchX.status, 200, "x-gzip on a fetch too");
});

// ---- Minor 2: the seeded pull requests ---------------------------------------------------------------------------

test("Minor 2: main's history is the repository's merged, approved pull requests, and a new one is numbered after them", async () => {
  const pulls = (await api("history-rewrite-unlogged", "vulnerable", "pulls")).pulls as { id: number; branch: string; title: string; author: string; state: string; approved: boolean; head: string }[];
  assert.deepEqual(
    pulls.map((p) => [p.id, p.title, p.author, p.state, p.approved]),
    [
      [1, "Add the status site", "Henrik Dahl", "merged", true],
      [2, "Add a phone line for locked-out customers", "Oskar Viklund", "merged", true],
      [3, "Remove the support line: the number is not Nordvik's", "Henrik Dahl", "merged", true],
    ],
  );
  assert.ok(pulls.every((p) => /^[a-z0-9-]{1,40}$/.test(p.branch) && /^[0-9a-f]{40}$/.test(p.head)), JSON.stringify(pulls));
  const tree = await cloneTo("seeded", "fixed");
  await gitc(tree, "checkout", "-q", "-b", "fix-typo");
  await commitFile(tree, "a.txt", "a\n", "Fix a typo");
  assert.equal((await gitc(tree, "push", "-q", "origin", "fix-typo")).code, 0);
  const now = (await api("forge-selftest", "fixed", "pulls")).pulls as { id: number; title: string; state: string; approved: boolean }[];
  assert.deepEqual(now.map((p) => [p.id, p.title, p.state, p.approved]), [
    [1, "Add the status site", "merged", true],
    [2, "Fix a typo", "open", false],
  ]);
});
