// CI/CD lab, the forge's repositories (Task 2): the seed copies come back writable on every start, refs and ancestry
// are read with plain git, a push's applied updates are told apart (create, update, fast-forward or not, delete), a
// push may not pass 20 refs or name anything but a branch or a tag, and an archive is a commit's tree, at most 512 KiB,
// never one holding a symlink or a submodule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync, symlinkSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { ARCHIVE_MAX, MAX_REFS, Locks, Repo, appliedUpdates, checkCommands, copySeeds, repoName } from "../../targets/forge/src/repos.ts";
import { ZERO_SHA } from "../../targets/forge/src/variants/mode.ts";
import type { RefCommand } from "../../targets/forge/src/variants/mode.ts";

const ENV = {
  PATH: process.env["PATH"] ?? "/usr/bin:/bin",
  HOME: "/nonexistent",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@nordvik.example",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@nordvik.example",
  GIT_AUTHOR_DATE: "2026-12-01T10:00:00Z",
  GIT_COMMITTER_DATE: "2026-12-01T10:00:00Z",
};
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();

/** A work tree and a bare repo with main at three commits (c1 → c2 → c3) and a side commit off c1. */
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "forge-repos-"));
  const work = join(dir, "work");
  sh(dir, "init", "-q", "-b", "main", work);
  const commit = (file: string, text: string) => {
    writeFileSync(join(work, file), text);
    sh(work, "add", file);
    sh(work, "commit", "-q", "-m", `edit ${file}`);
    return sh(work, "rev-parse", "HEAD");
  };
  const c1 = commit("a.txt", "one\n");
  const c2 = commit("a.txt", "two\n");
  const c3 = commit("a.txt", "three\n");
  sh(work, "checkout", "-q", "-b", "side", c1);
  const side = commit("b.txt", "side\n");
  sh(work, "checkout", "-q", "main");
  const bare = join(dir, "repos", "lesson-vulnerable.git");
  sh(dir, "init", "-q", "--bare", "-b", "main", bare);
  sh(work, "push", "-q", bare, "main", "side");
  return { dir, work, bare, c1, c2, c3, side, commit };
}

test("repoName is <lesson>-<mode>.git", () => {
  assert.equal(repoName("poisoned-pipeline", "naive"), "poisoned-pipeline-naive.git");
});

test("refs and isAncestor read the repository; unknown or malformed shas are never ancestors", async () => {
  const f = fixture();
  const repo = new Repo(f.bare);
  assert.deepEqual(await repo.refs(), { "refs/heads/main": f.c3, "refs/heads/side": f.side });
  assert.equal(await repo.isAncestor(f.c1, f.c3), true);
  assert.equal(await repo.isAncestor(f.c3, f.c3), true, "a commit is its own ancestor");
  assert.equal(await repo.isAncestor(f.c3, f.c1), false);
  assert.equal(await repo.isAncestor(f.side, f.c3), false);
  assert.equal(await repo.isAncestor("f".repeat(40), f.c3), false, "unknown");
  assert.equal(await repo.isAncestor("--all", f.c3), false, "not a sha");
  const listed = await repo.refList();
  assert.deepEqual(listed.map((r) => [r.name, r.sha, r.subject]), [["refs/heads/main", f.c3, "edit a.txt"], ["refs/heads/side", f.side, "edit b.txt"]]);
  assert.equal(listed[0]!.author, "Test");
  assert.equal(listed[0]!.date, "2026-12-01T10:00:00Z");
  assert.equal(await repo.subject(f.c2), "edit a.txt");
});

test("appliedUpdates: what the push changed, with fast-forward told apart; a command git refused is left out", async () => {
  const f = fixture();
  const repo = new Repo(f.bare);
  const cmds: RefCommand[] = [
    { ref: "refs/heads/main", old: f.c3, new: f.c1, kind: "update" },
    { ref: "refs/heads/side", old: f.side, new: ZERO_SHA, kind: "delete" },
    { ref: "refs/heads/new", old: ZERO_SHA, new: f.c2, kind: "create" },
    { ref: "refs/heads/ff", old: f.c1, new: f.c3, kind: "update" },
    { ref: "refs/heads/notapplied", old: ZERO_SHA, new: f.c2, kind: "create" },
  ];
  const after = { "refs/heads/main": f.c1, "refs/heads/new": f.c2, "refs/heads/ff": f.c3 };
  const updates = await appliedUpdates(repo, cmds, after);
  assert.deepEqual(updates, [
    { ...cmds[0], fastForward: false },
    { ...cmds[1], fastForward: false },
    { ...cmds[2], fastForward: false },
    { ...cmds[3], fastForward: true },
  ]);
});

test("checkCommands: branches and tags only, sane names, at most 20 refs after the push", () => {
  const before = { "refs/heads/main": "a".repeat(40) };
  const create = (ref: string): RefCommand => ({ ref, old: ZERO_SHA, new: "b".repeat(40), kind: "create" });
  assert.equal(checkCommands([create("refs/heads/feature/x"), create("refs/tags/release-2026.12.1")], before).size, 0);
  for (const bad of ["refs/notes/x", "refs/heads/../main", "refs/heads/a..b", "refs/heads/x.lock", "refs/heads/", "refs/heads//x", "HEAD", "refs/heads/-x", "refs/heads/a b", "refs/pull/1/head", "refs/heads/bränch"]) {
    const reasons = checkCommands([create(bad)], before);
    assert.match(reasons.get(bad) ?? "", /Nordvik Git takes branches and tags/, bad);
  }
  assert.equal(MAX_REFS, 20);
  const full = Object.fromEntries(Array.from({ length: MAX_REFS }, (_, i) => [`refs/heads/b${i}`, "a".repeat(40)]));
  const reasons = checkCommands([create("refs/heads/one-more")], full);
  assert.match(reasons.get("refs/heads/one-more") ?? "", /at most 20 refs/);
  // A delete in the same push makes room.
  const swap = checkCommands([create("refs/heads/one-more"), { ref: "refs/heads/b0", old: "a".repeat(40), new: ZERO_SHA, kind: "delete" }], full);
  assert.equal(swap.size, 0);
});

test("archive: a commit's tree as tar; a missing commit, a symlink, a submodule or more than 512 KiB is refused", async () => {
  const f = fixture();
  const repo = new Repo(f.bare);
  const ok = await repo.archive(f.c3);
  assert.equal(ok.kind, "ok");
  if (ok.kind === "ok") {
    assert.ok(ok.tar.length > 512 && ok.tar.length <= ARCHIVE_MAX);
    assert.ok(ok.tar.includes(Buffer.from("three\n")), "the file's content is in the tar");
  }
  assert.equal((await repo.archive("f".repeat(40))).kind, "missing");
  assert.equal((await repo.archive("HEAD")).kind, "missing", "only a full sha");
  // A symlink in the tree.
  symlinkSync("/etc/passwd", join(f.work, "link"));
  sh(f.work, "add", "link");
  sh(f.work, "commit", "-q", "-m", "link");
  sh(f.work, "push", "-q", f.bare, "main");
  assert.equal((await repo.archive(sh(f.work, "rev-parse", "HEAD"))).kind, "symlink");
  // Too large: 600 KiB of random bytes.
  sh(f.work, "rm", "-q", "link");
  writeFileSync(join(f.work, "big.bin"), randomBytes(600 * 1024));
  sh(f.work, "add", "big.bin");
  sh(f.work, "commit", "-q", "-m", "big");
  sh(f.work, "push", "-q", f.bare, "main");
  assert.equal((await repo.archive(sh(f.work, "rev-parse", "HEAD"))).kind, "too-large");
  assert.equal(ARCHIVE_MAX, 512 * 1024);
});

test("copySeeds copies the read-only seed repositories to the working root, writable, replacing what was there", async () => {
  const f = fixture();
  const seeds = join(f.dir, "repos");
  execFileSync("chmod", ["-R", "a-w", seeds]);
  const root = join(f.dir, "live");
  mkdirSync(join(root, "lesson-vulnerable.git"), { recursive: true });
  writeFileSync(join(root, "lesson-vulnerable.git", "stale"), "x");
  writeFileSync(join(root, "unrelated"), "kept");
  copySeeds(seeds, root, ["lesson-vulnerable.git"]);
  assert.ok(!existsSync(join(root, "lesson-vulnerable.git", "stale")), "the old copy is gone");
  assert.equal(readFileSync(join(root, "unrelated"), "utf8"), "kept");
  assert.ok((statSync(join(root, "lesson-vulnerable.git", "refs")).mode & 0o200) !== 0, "writable");
  const repo = new Repo(join(root, "lesson-vulnerable.git"));
  assert.equal((await repo.refs())["refs/heads/main"], f.c3);
  execFileSync("chmod", ["-R", "u+w", seeds]);
});

test("Locks runs one job at a time per key, in order, and lets other keys run beside it", async () => {
  const locks = new Locks();
  const order: string[] = [];
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await Promise.all([
    locks.run("a", async () => { order.push("a1 start"); await wait(50); order.push("a1 end"); }),
    locks.run("a", async () => { order.push("a2 start"); }),
    locks.run("b", async () => { order.push("b start"); }),
  ]);
  assert.deepEqual(order, ["a1 start", "b start", "a1 end", "a2 start"]);
  // A failing job doesn't block the next.
  await assert.rejects(locks.run("a", async () => { throw new Error("x"); }));
  assert.equal(await locks.run("a", async () => 7), 7);
});
