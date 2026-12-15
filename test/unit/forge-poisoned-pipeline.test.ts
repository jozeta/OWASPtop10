// CICD-SEC-4 poisoned-pipeline: the forge's three mode files (targets/forge/src/variants/poisoned-pipeline/). The
// contractor ext.mikael signs in with his password in every mode and may push any branch but main; only main deploys.
// Vulnerable runs a pull request's own pipeline file with DEPLOY_TOKEN; Naive runs main's file (whose `npm test` runs
// the pull request's package.json) with DEPLOY_TOKEN; Fixed runs main's file and gives a pull request's build no
// secret, and its deploy API takes the token for main only. The seed repository is the status site with a
// package.json whose test script main's pipeline file runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { policyOf } from "../../targets/forge/src/variants/index.ts";
import type { ForgeContext, Mode, PushEvent, RefCommand } from "../../targets/forge/src/variants/mode.ts";
import { ZERO_SHA } from "../../targets/forge/src/variants/mode.ts";
import { deployToken } from "../../targets/forge/src/secrets.ts";
import { CONTRACTOR, CONTRACTOR_PASSWORD } from "../../targets/forge/src/variants/poisoned-pipeline/contractor.ts";

const LESSON = "poisoned-pipeline";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const MAIN = "refs/heads/main";
const BRANCH = "refs/heads/status-fix";
const SHA = "a".repeat(40);

const ctx = (mode: Mode): ForgeContext => ({
  lesson: LESSON,
  mode,
  actor: { name: CONTRACTOR, via: "password" },
  repo: { refs: async () => ({ [MAIN]: SHA }), isAncestor: async () => true },
  lastMain: SHA,
});
const event = (mode: Mode, ref: string): PushEvent => ({ lesson: LESSON, mode, actor: { name: CONTRACTOR, via: "password" }, ref, sha: SHA, isPull: ref !== MAIN });
const policy = (mode: Mode) => {
  const p = policyOf(LESSON, mode);
  assert.ok(p, `${LESSON}/${mode} is a forge variant`);
  return p;
};
const push = (ref: string, kind: RefCommand["kind"] = "create"): RefCommand => ({ ref, old: ZERO_SHA, new: SHA, kind });

for (const mode of MODES) {
  test(`${mode}: ext.mikael signs in with his password only; anyone else is a 401`, async () => {
    const { repo, lastMain } = ctx(mode);
    const c = { lesson: LESSON, mode, repo, lastMain };
    assert.deepEqual(await policy(mode).authenticate(CONTRACTOR, CONTRACTOR_PASSWORD, c), { name: CONTRACTOR, via: "password" });
    assert.equal(await policy(mode).authenticate(CONTRACTOR, `${CONTRACTOR_PASSWORD}x`, c), null);
    assert.equal(await policy(mode).authenticate("henrik.dahl", CONTRACTOR_PASSWORD, c), null);
  });

  test(`${mode}: the contractor may push a branch (its pull request), never main or a tag`, async () => {
    const actor = { name: CONTRACTOR, via: "password" as const };
    assert.deepEqual(await policy(mode).mayPush(actor, push(BRANCH), ctx(mode)), { allow: true });
    assert.deepEqual(await policy(mode).mayPush(actor, push(MAIN, "update"), ctx(mode)), { allow: false, reason: "main is protected: open a pull request" });
    assert.deepEqual(await policy(mode).mayPush(actor, push("refs/tags/v1"), ctx(mode)), { allow: false, reason: "main is protected: open a pull request" });
  });

  test(`${mode}: only a build of main deploys`, async () => {
    assert.equal(await policy(mode).deploysOn(event(mode, MAIN), ctx(mode)), true);
    assert.equal(await policy(mode).deploysOn(event(mode, BRANCH), ctx(mode)), false);
  });
}

test("vulnerable: a pull request's build runs its own pipeline file, with DEPLOY_TOKEN", async () => {
  assert.deepEqual(await policy("vulnerable").pipelineFor(event("vulnerable", BRANCH), ctx("vulnerable")), { from: "pushed" });
  assert.deepEqual(await policy("vulnerable").secretsFor(event("vulnerable", BRANCH), ctx("vulnerable")), ["DEPLOY_TOKEN"]);
});

test("naive: every build runs main's pipeline file, and a pull request's build still gets DEPLOY_TOKEN", async () => {
  assert.deepEqual(await policy("naive").pipelineFor(event("naive", BRANCH), ctx("naive")), { from: "main" });
  assert.deepEqual(await policy("naive").secretsFor(event("naive", BRANCH), ctx("naive")), ["DEPLOY_TOKEN"]);
});

test("fixed: main's pipeline file, and DEPLOY_TOKEN for a build of main only", async () => {
  assert.deepEqual(await policy("fixed").pipelineFor(event("fixed", BRANCH), ctx("fixed")), { from: "main" });
  assert.deepEqual(await policy("fixed").secretsFor(event("fixed", BRANCH), ctx("fixed")), []);
  assert.deepEqual(await policy("fixed").secretsFor(event("fixed", MAIN), ctx("fixed")), ["DEPLOY_TOKEN"]);
});

test("the deploy API: vulnerable and naive take the mode's token for any ref; fixed for main only; nobody takes another mode's", async () => {
  for (const mode of MODES) {
    const token = deployToken(LESSON, mode);
    const other = deployToken(LESSON, mode === "fixed" ? "naive" : "fixed");
    assert.deepEqual(await policy(mode).mayDeploy(token, MAIN, ctx(mode)), { allow: true }, mode);
    assert.equal((await policy(mode).mayDeploy(other, MAIN, ctx(mode))).allow, false, mode);
    assert.equal((await policy(mode).mayDeploy("", MAIN, ctx(mode))).allow, false, mode);
    assert.equal((await policy(mode).mayDeploy(token, BRANCH, ctx(mode))).allow, mode !== "fixed", mode);
  }
  assert.deepEqual(await policy("fixed").mayDeploy(deployToken(LESSON, "fixed"), BRANCH, ctx("fixed")), { allow: false, reason: "This token deploys main only." });
  assert.deepEqual(await policy("vulnerable").mayDeploy("nope", BRANCH, ctx("vulnerable")), { allow: false, reason: "This token can't deploy." });
});

test("the seed: the status site, a package.json whose test script checks it, and a pipeline file that runs npm test", () => {
  const out = mkdtempSync(join(tmpdir(), "forge-seed-pp-"));
  try {
    execFileSync("sh", [new URL("../../targets/forge/seed/make-repos.sh", import.meta.url).pathname, join(out, "repos")], { env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" }, stdio: "pipe" });
    for (const mode of MODES) {
      const git = (...args: string[]) => execFileSync("git", ["-C", join(out, "repos", `${LESSON}-${mode}.git`), ...args], { encoding: "utf8" });
      assert.deepEqual(JSON.parse(git("show", "main:.nordvik-ci.json")), { steps: [["npm", "test"]] });
      const pkg = JSON.parse(git("show", "main:package.json")) as { scripts: Record<string, string> };
      assert.equal(pkg.scripts["test"], "node test/site.test.js");
      assert.match(git("show", "main:test/site.test.js"), /class="banner"/);
      assert.match(git("show", "main:site/index.html"), /<p class="banner">All systems operational\.<\/p>/);
      assert.deepEqual(git("for-each-ref", "--format=%(refname)").trim().split("\n"), [MAIN]);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
