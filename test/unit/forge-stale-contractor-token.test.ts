// CICD-SEC-2 stale-contractor-token: the forge's three mode files (targets/forge/src/variants/stale-contractor-token/).
// Jonas Berg (ext.jonas) was a contractor until October, when offboarding disabled his account; his laptop, sold
// since, kept his saved git password and a personal access token (the attacker image's /opt/leaks/jonas-laptop/<mode>/).
// Vulnerable signs him in with either: offboarding did nothing. Naive refuses the password ("This account is
// disabled.") but checks a token on its own, so the token still signs in. Fixed refuses both: a disabled account's
// tokens are revoked with it, and a token expires 90 days after it was made. main deploys in every mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { policyOf } from "../../targets/forge/src/variants/index.ts";
import type { Actor, ForgeContext, Mode, PushEvent } from "../../targets/forge/src/variants/mode.ts";
import { ZERO_SHA } from "../../targets/forge/src/variants/mode.ts";
import { CONTRACTOR, LAPTOP, TOKEN_CREATED } from "../../targets/forge/src/variants/stale-contractor-token/accounts.ts";
import type { Account } from "../../targets/forge/src/variants/stale-contractor-token/accounts.ts";
import { tokenRefusal } from "../../targets/forge/src/variants/stale-contractor-token/fixed.ts";

const LESSON = "stale-contractor-token";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const MAIN = "refs/heads/main";
const SHA = "a".repeat(40);
const DAY = 86_400_000;

const ctx = (mode: Mode, actor: Actor | null = null): ForgeContext => ({
  lesson: LESSON,
  mode,
  actor,
  repo: { refs: async () => ({ [MAIN]: SHA }), isAncestor: async () => true },
  lastMain: SHA,
});
const signIn = (mode: Mode, user: string, secret: string) => {
  const { repo, lastMain } = ctx(mode);
  return policy(mode).authenticate(user, secret, { lesson: LESSON, mode, repo, lastMain });
};
const event = (mode: Mode, ref: string): PushEvent => ({ lesson: LESSON, mode, actor: { name: CONTRACTOR, via: "token" }, ref, sha: SHA, isPull: ref !== MAIN });
const policy = (mode: Mode) => {
  const p = policyOf(LESSON, mode);
  assert.ok(p, `${LESSON}/${mode} is a forge variant`);
  return p;
};

test("the laptop holds a password and a token per mode, all different, the tokens obviously fake and the passwords in no wordlist", () => {
  const values = MODES.flatMap((m) => [LAPTOP[m].password, LAPTOP[m].token]);
  assert.equal(new Set(values).size, 6);
  for (const m of MODES) assert.match(LAPTOP[m].token, /^DEMO-PAT-JONAS-[0-9A-F]{16}-NOT-REAL$/);
  const dir = new URL("../../attacker/wordlists/", import.meta.url).pathname;
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), "utf8");
    for (const m of MODES) assert.ok(!text.includes(LAPTOP[m].password), `${LAPTOP[m].password} in ${f}`);
  }
});

test("the attacker image writes each mode's laptop files with the forge's values (P-F17)", () => {
  const dockerfile = readFileSync(new URL("../../attacker/Dockerfile", import.meta.url), "utf8");
  for (const m of MODES) {
    assert.ok(dockerfile.includes(`http://${CONTRACTOR}:${LAPTOP[m].password}@10.68.0.23:3000`), `${m}'s saved password`);
    assert.ok(dockerfile.includes(`'${LAPTOP[m].token}\\n' > /opt/leaks/jonas-laptop/${m}/.config/nordvik/token`), `${m}'s token`);
  }
});

for (const mode of MODES) {
  test(`${mode}: a wrong secret, another mode's secret or another name is a 401 (null)`, async () => {
    assert.equal(await signIn(mode, CONTRACTOR, "wrong"), null);
    assert.equal(await signIn(mode, "henrik.dahl", LAPTOP[mode].password), null);
    assert.equal(await signIn(mode, "henrik.dahl", LAPTOP[mode].token), null);
    for (const other of MODES.filter((m) => m !== mode)) {
      assert.equal(await signIn(mode, CONTRACTOR, LAPTOP[other].password), null, `${other}'s password`);
      assert.equal(await signIn(mode, CONTRACTOR, LAPTOP[other].token), null, `${other}'s token`);
    }
  });

  test(`${mode}: any signed-in push is allowed, and only main deploys`, async () => {
    const actor: Actor = { name: CONTRACTOR, via: "password" };
    assert.deepEqual(await policy(mode).mayPush(actor, { ref: MAIN, old: SHA, new: "b".repeat(40), kind: "update" }, ctx(mode, actor)), { allow: true });
    assert.deepEqual(await policy(mode).mayPush(actor, { ref: "refs/heads/x", old: ZERO_SHA, new: SHA, kind: "create" }, ctx(mode, actor)), { allow: true });
    assert.equal(await policy(mode).deploysOn(event(mode, MAIN), ctx(mode)), true);
    assert.equal(await policy(mode).deploysOn(event(mode, "refs/heads/x"), ctx(mode)), false);
  });
}

test("vulnerable: offboarding did nothing, the saved password and the token both sign ext.jonas in", async () => {
  assert.deepEqual(await signIn("vulnerable", CONTRACTOR, LAPTOP.vulnerable.password), { name: CONTRACTOR, via: "password" });
  assert.deepEqual(await signIn("vulnerable", CONTRACTOR, LAPTOP.vulnerable.token), { name: CONTRACTOR, via: "token" });
});

test("naive: the password is refused (the account is disabled), but the token still signs in", async () => {
  assert.deepEqual(await signIn("naive", CONTRACTOR, LAPTOP.naive.password), { allow: false, reason: "This account is disabled." });
  assert.deepEqual(await signIn("naive", CONTRACTOR, LAPTOP.naive.token), { name: CONTRACTOR, via: "token" });
});

test("fixed: the password is refused as disabled, the token as revoked", async () => {
  assert.deepEqual(await signIn("fixed", CONTRACTOR, LAPTOP.fixed.password), { allow: false, reason: "This account is disabled." });
  assert.deepEqual(await signIn("fixed", CONTRACTOR, LAPTOP.fixed.token), { allow: false, reason: "This token was revoked." });
});

test("fixed, the second layer: an active account's token expires 90 days after it was made", () => {
  const active: Account = { name: "henrik.dahl", disabledOn: null };
  const disabled: Account = { name: CONTRACTOR, disabledOn: "2026-10-30" };
  const made = Date.parse(TOKEN_CREATED);
  assert.equal(tokenRefusal({ owner: active, createdOn: TOKEN_CREATED }, made + 89 * DAY), null);
  assert.deepEqual(tokenRefusal({ owner: active, createdOn: TOKEN_CREATED }, made + 90 * DAY), { allow: false, reason: "This token expired." });
  assert.deepEqual(tokenRefusal({ owner: disabled, createdOn: TOKEN_CREATED }, made + DAY), { allow: false, reason: "This token was revoked." });
});

test("the seed: Jonas's commit on the status site, then Henrik's that took him off MAINTAINERS; main's tip is Henrik's", () => {
  const out = mkdtempSync(join(tmpdir(), "forge-seed-sct-"));
  try {
    execFileSync("sh", [new URL("../../targets/forge/seed/make-repos.sh", import.meta.url).pathname, join(out, "repos")], { env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" }, stdio: "pipe" });
    for (const mode of MODES) {
      const git = (...args: string[]) => execFileSync("git", ["-C", join(out, "repos", `${LESSON}-${mode}.git`), ...args], { encoding: "utf8" });
      assert.match(git("show", "main:site/index.html"), /<p class="banner">All systems operational\.<\/p>/);
      assert.equal(git("log", "--format=%an <%ae>: %s", "main"), [
        "Henrik Dahl <henrik.dahl@nordvik.example>: Remove Jonas from MAINTAINERS: his contract ended",
        "Jonas Berg <ext.jonas@nordvik.example>: Show when the status was last checked",
        "Henrik Dahl <henrik.dahl@nordvik.example>: Add the status site",
        "",
      ].join("\n"));
      assert.doesNotMatch(git("show", "main:MAINTAINERS"), /Jonas/);
      assert.deepEqual(git("for-each-ref", "--format=%(refname)").trim().split("\n"), [MAIN]);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
