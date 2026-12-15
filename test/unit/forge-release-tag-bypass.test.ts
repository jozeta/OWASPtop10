// CICD-SEC-1 release-tag-bypass: the forge's three mode files (targets/forge/src/variants/release-tag-bypass/). Henrik
// Dahl signs in with his password in every mode; the release bot is the account that merges approved pull requests and
// tags releases. Vulnerable lets any account push any ref, and deploys main and release-* tags; Naive refuses a push of
// main by anyone but the release bot ("main requires an approved pull request") but leaves tags free, and still deploys
// any release-* tag; Fixed protects main and the release-* tags (only the release bot) and, as a second layer, deploys
// only a commit reachable from main. The seed repository is the status site with the release bot's release tag.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { policyOf } from "../../targets/forge/src/variants/index.ts";
import type { Actor, ForgeContext, Mode, PushEvent, RefCommand } from "../../targets/forge/src/variants/mode.ts";
import { ZERO_SHA } from "../../targets/forge/src/variants/mode.ts";
import { DEVELOPER, DEVELOPER_PASSWORD, RELEASE_BOT } from "../../targets/forge/src/variants/release-tag-bypass/accounts.ts";

const LESSON = "release-tag-bypass";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const MAIN = "refs/heads/main";
const TAG = "refs/tags/release-2026.12.1";
const ON_MAIN = "a".repeat(40);
const OFF_MAIN = "b".repeat(40);

const henrik: Actor = { name: DEVELOPER, via: "password" };
const bot: Actor = { name: RELEASE_BOT, via: "token" };
/** A repository whose main is ON_MAIN; OFF_MAIN is a commit no branch has (the attacker's, pushed with a tag). */
const ctx = (mode: Mode, actor: Actor | null = henrik): ForgeContext => ({
  lesson: LESSON,
  mode,
  actor,
  repo: { refs: async () => ({ [MAIN]: ON_MAIN }), isAncestor: async (a, b) => b === ON_MAIN && a === ON_MAIN },
  lastMain: ON_MAIN,
});
const event = (mode: Mode, ref: string, sha: string): PushEvent => ({ lesson: LESSON, mode, actor: henrik, ref, sha, isPull: ref.startsWith("refs/heads/") && ref !== MAIN });
const policy = (mode: Mode) => {
  const p = policyOf(LESSON, mode);
  assert.ok(p, `${LESSON}/${mode} is a forge variant`);
  return p;
};
const cmd = (ref: string, kind: RefCommand["kind"] = "create"): RefCommand => ({ ref, old: kind === "create" ? ZERO_SHA : ON_MAIN, new: kind === "delete" ? ZERO_SHA : OFF_MAIN, kind });

for (const mode of MODES) {
  test(`${mode}: henrik.dahl signs in with his password; a wrong one or another name is a 401`, async () => {
    const { repo, lastMain } = ctx(mode);
    const c = { lesson: LESSON, mode, repo, lastMain };
    assert.deepEqual(await policy(mode).authenticate(DEVELOPER, DEVELOPER_PASSWORD, c), { name: DEVELOPER, via: "password" });
    assert.equal(await policy(mode).authenticate(DEVELOPER, `${DEVELOPER_PASSWORD}x`, c), null);
    assert.equal(await policy(mode).authenticate(RELEASE_BOT, DEVELOPER_PASSWORD, c), null);
  });

  test(`${mode}: a branch push is allowed (its pull request) and never deploys`, async () => {
    assert.deepEqual(await policy(mode).mayPush(henrik, cmd("refs/heads/status-copy"), ctx(mode)), { allow: true });
    assert.equal(await policy(mode).deploysOn(event(mode, "refs/heads/status-copy", ON_MAIN), ctx(mode)), false);
    assert.equal(await policy(mode).deploysOn(event(mode, "refs/tags/v2", ON_MAIN), ctx(mode)), false, "only release-* tags deploy");
  });

  test(`${mode}: the release bot may push main and a release tag, and both deploy main's commits`, async () => {
    assert.deepEqual(await policy(mode).mayPush(bot, cmd(MAIN, "update"), ctx(mode, bot)), { allow: true });
    assert.deepEqual(await policy(mode).mayPush(bot, cmd(TAG), ctx(mode, bot)), { allow: true });
    assert.equal(await policy(mode).deploysOn(event(mode, MAIN, ON_MAIN), ctx(mode, bot)), true);
    assert.equal(await policy(mode).deploysOn(event(mode, TAG, ON_MAIN), ctx(mode, bot)), true);
  });
}

test("vulnerable: henrik may push main and a release tag; both deploy, the tag's commit off main too", async () => {
  const p = policy("vulnerable");
  assert.deepEqual(await p.mayPush(henrik, cmd(MAIN, "update"), ctx("vulnerable")), { allow: true });
  assert.deepEqual(await p.mayPush(henrik, cmd(TAG), ctx("vulnerable")), { allow: true });
  assert.equal(await p.deploysOn(event("vulnerable", TAG, OFF_MAIN), ctx("vulnerable")), true);
});

test("naive: main requires an approved pull request (an update or a delete), but henrik's release tag is allowed and deploys a commit off main", async () => {
  const p = policy("naive");
  const refused = { allow: false, reason: "main requires an approved pull request" };
  assert.deepEqual(await p.mayPush(henrik, cmd(MAIN, "update"), ctx("naive")), refused);
  assert.deepEqual(await p.mayPush(henrik, cmd(MAIN, "delete"), ctx("naive")), refused);
  assert.deepEqual(await p.mayPush(henrik, cmd(TAG), ctx("naive")), { allow: true });
  assert.equal(await p.deploysOn(event("naive", TAG, OFF_MAIN), ctx("naive")), true);
});

test("fixed: main and release-* tags are the release bot's; henrik's push of either is refused with a reason", async () => {
  const p = policy("fixed");
  assert.deepEqual(await p.mayPush(henrik, cmd(MAIN, "update"), ctx("fixed")), { allow: false, reason: "main requires an approved pull request" });
  assert.deepEqual(await p.mayPush(henrik, cmd(TAG), ctx("fixed")), { allow: false, reason: "only the release bot may create release-* tags" });
  assert.deepEqual(await p.mayPush(henrik, cmd("refs/tags/release-2026.11.1", "delete"), ctx("fixed")), { allow: false, reason: "only the release bot may create release-* tags" });
  assert.deepEqual(await p.mayPush(henrik, cmd("refs/tags/v2"), ctx("fixed")), { allow: true }, "other tags are free; they don't deploy");
});

test("fixed, the second layer: even a release tag deploys only a commit reachable from main", async () => {
  const p = policy("fixed");
  assert.equal(await p.deploysOn(event("fixed", TAG, OFF_MAIN), ctx("fixed", bot)), false);
  assert.equal(await p.deploysOn(event("fixed", TAG, ON_MAIN), ctx("fixed", bot)), true);
  const noMain: ForgeContext = { ...ctx("fixed", bot), repo: { refs: async () => ({}), isAncestor: async () => true } };
  assert.equal(await p.deploysOn(event("fixed", TAG, ON_MAIN), noMain), false, "no main, nothing is reachable from it");
});

test("the seed: the status site on main, and the release bot's release-2026.11.1 tag on main's commit", () => {
  const out = mkdtempSync(join(tmpdir(), "forge-seed-rt-"));
  try {
    execFileSync("sh", [new URL("../../targets/forge/seed/make-repos.sh", import.meta.url).pathname, join(out, "repos")], { env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" }, stdio: "pipe" });
    for (const mode of MODES) {
      const git = (...args: string[]) => execFileSync("git", ["-C", join(out, "repos", `${LESSON}-${mode}.git`), ...args], { encoding: "utf8" });
      assert.match(git("show", "main:site/index.html"), /<p class="banner">All systems operational\.<\/p>/);
      assert.deepEqual(git("for-each-ref", "--format=%(refname)").trim().split("\n"), [MAIN, "refs/tags/release-2026.11.1"]);
      assert.equal(git("rev-parse", "release-2026.11.1^{commit}"), git("rev-parse", "main"));
      assert.match(git("for-each-ref", "--format=%(taggername) %(contents:subject)", "refs/tags/release-2026.11.1"), /^Nordvik release bot Release 2026\.11\.1$/m);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
