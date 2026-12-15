// CICD-SEC-10 history-rewrite-unlogged: the forge's three mode files (targets/forge/src/variants/history-rewrite-unlogged/).
// Oskar Viklund (oskar.viklund), a developer with push rights to main, rewrites main to drop Henrik's commit that took
// out Oskar's "support line" again. No mode blocks it (ruling S-6: Fixed detects, it doesn't block); the modes differ
// in what the Audit log records. Vulnerable: nothing. Naive: a "Force push" alert for a non-fast-forward update, so a
// delete of main and a new main (two ordinary updates) raise nothing. Fixed: every ref update as a line with old → new
// and the actor, and "History of main was rewritten" for any new value of main its last value is not an ancestor of
// (ctx.lastMain, so a delete then a create counts too).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { policyOf } from "../../targets/forge/src/variants/index.ts";
import type { Actor, AuditLog, ForgeContext, Mode, PushEvent, RefUpdate } from "../../targets/forge/src/variants/mode.ts";
import { ZERO_SHA } from "../../targets/forge/src/variants/mode.ts";
import { INSIDER, INSIDER_PASSWORD, REWRITTEN } from "../../targets/forge/src/variants/history-rewrite-unlogged/accounts.ts";

const LESSON = "history-rewrite-unlogged";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const MAIN = "refs/heads/main";
const OSKAR: Actor = { name: INSIDER, via: "password" };
// main's history: A (the site), B (Oskar's support line), C (Henrik's removal). The rewrite sets main back to B.
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const D = "d".repeat(40); // a new commit on top of C: a fast-forward
const ANCESTORS: Record<string, string[]> = { [A]: [A], [B]: [A, B], [C]: [A, B, C], [D]: [A, B, C, D] };

const policy = (mode: Mode) => {
  const p = policyOf(LESSON, mode);
  assert.ok(p, `${LESSON}/${mode} is a forge variant`);
  return p;
};
const ctx = (mode: Mode, lastMain: string | null): ForgeContext => ({
  lesson: LESSON,
  mode,
  actor: OSKAR,
  repo: { refs: async () => ({ [MAIN]: lastMain ?? A }), isAncestor: async (a, b) => (ANCESTORS[b] ?? []).includes(a) },
  lastMain,
});
const update = (ref: string, old: string, now: string, fastForward = false): RefUpdate => ({
  ref,
  old,
  new: now,
  kind: old === ZERO_SHA ? "create" : now === ZERO_SHA ? "delete" : "update",
  fastForward,
});

interface Recorded {
  lines: { level: "INFO" | "WARN"; component: string; message: string }[];
  alerts: { title: string; detail: string }[];
}
function recorder(): [AuditLog, Recorded] {
  const r: Recorded = { lines: [], alerts: [] };
  return [
    {
      info: (component, message) => void r.lines.push({ level: "INFO", component, message }),
      warn: (component, message) => void r.lines.push({ level: "WARN", component, message }),
      alert: (title, detail) => void r.alerts.push({ title, detail }),
    },
    r,
  ];
}
/** Runs the mode's audit over a sequence of pushes, each with main's last value before it, as the forge passes it. */
async function audit(mode: Mode, steps: [RefUpdate, string | null][]): Promise<Recorded> {
  const [log, r] = recorder();
  for (const [u, last] of steps) await policy(mode).audit(u, log, ctx(mode, last));
  return r;
}
const forcePush = (): [RefUpdate, string | null][] => [[update(MAIN, C, B), C]];
const deleteThenCreate = (): [RefUpdate, string | null][] => [
  [update(MAIN, C, ZERO_SHA), C],
  [update(MAIN, ZERO_SHA, B), C],
];

test("the insider signs in with his password in every mode; anything else is a 401; the password is in no wordlist", async () => {
  for (const mode of MODES) {
    const { repo, lastMain } = ctx(mode, C);
    const signIn = (u: string, s: string) => policy(mode).authenticate(u, s, { lesson: LESSON, mode, repo, lastMain });
    assert.deepEqual(await signIn(INSIDER, INSIDER_PASSWORD), OSKAR);
    assert.equal(await signIn(INSIDER, `${INSIDER_PASSWORD}x`), null);
    assert.equal(await signIn("henrik.dahl", INSIDER_PASSWORD), null);
  }
  const dir = new URL("../../attacker/wordlists/", import.meta.url).pathname;
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f), "utf8").includes(INSIDER_PASSWORD), `in ${f}`);
});

test("no mode blocks a rewrite (S-6): a force push, a delete of main and a new main are all allowed; main deploys", async () => {
  for (const mode of MODES) {
    const c = ctx(mode, C);
    for (const u of [update(MAIN, C, B), update(MAIN, C, ZERO_SHA), update(MAIN, ZERO_SHA, B)]) {
      assert.deepEqual(await policy(mode).mayPush(OSKAR, { ref: u.ref, old: u.old, new: u.new, kind: u.kind }, c), { allow: true }, `${mode} ${u.kind}`);
    }
    const event = (ref: string): PushEvent => ({ lesson: LESSON, mode, actor: OSKAR, ref, sha: B, isPull: ref !== MAIN });
    assert.equal(await policy(mode).deploysOn(event(MAIN), c), true);
    assert.equal(await policy(mode).deploysOn(event("refs/heads/topic"), c), false);
  }
});

test("vulnerable records nothing: a force push, a delete and a new main, an ordinary push", async () => {
  for (const steps of [forcePush(), deleteThenCreate(), [[update(MAIN, C, D, true), C]] as [RefUpdate, string | null][]]) {
    assert.deepEqual(await audit("vulnerable", steps), { lines: [], alerts: [] });
  }
});

test("naive alerts on a non-fast-forward update only: the force push alerts, a delete and a new main raise nothing", async () => {
  const forced = await audit("naive", forcePush());
  assert.deepEqual(forced.alerts, [{ title: "Force push", detail: `${INSIDER} force-pushed refs/heads/main (ccccccc → bbbbbbb)` }]);
  assert.deepEqual(forced.lines, [{ level: "WARN", component: "push", message: `force push to refs/heads/main ccccccc → bbbbbbb by ${INSIDER}` }]);
  assert.deepEqual(await audit("naive", deleteThenCreate()), { lines: [], alerts: [] });
  assert.deepEqual(await audit("naive", [[update(MAIN, C, D, true), C]]), { lines: [], alerts: [] });
});

test("fixed logs every ref update with old → new and the actor, and alerts on any main its last value is not in", async () => {
  const forced = await audit("fixed", forcePush());
  assert.deepEqual(forced.lines, [{ level: "WARN", component: "push", message: `update refs/heads/main ccccccc → bbbbbbb by ${INSIDER}, not a fast-forward of ccccccc` }]);
  assert.deepEqual(forced.alerts, [{ title: REWRITTEN, detail: `${INSIDER} set main to bbbbbbb; ccccccc is no longer in its history` }]);

  const twoSteps = await audit("fixed", deleteThenCreate());
  assert.deepEqual(twoSteps.lines, [
    { level: "WARN", component: "push", message: `delete refs/heads/main ccccccc → 0000000 by ${INSIDER}` },
    { level: "WARN", component: "push", message: `create refs/heads/main 0000000 → bbbbbbb by ${INSIDER}, not a fast-forward of ccccccc` },
  ]);
  assert.deepEqual(twoSteps.alerts, [{ title: REWRITTEN, detail: `${INSIDER} set main to bbbbbbb; ccccccc is no longer in its history` }]);
});

test("fixed: a fast-forward, a delete and a re-create at a descendant, another branch, a first main: lines, no alert", async () => {
  const ok = await audit("fixed", [
    [update(MAIN, C, D, true), C],
    [update(MAIN, D, ZERO_SHA), D],
    [update(MAIN, ZERO_SHA, D), D],
    [update("refs/heads/topic", ZERO_SHA, B), D],
    [update("refs/heads/topic", B, A), D],
    [update("refs/tags/v1", ZERO_SHA, A), D],
  ]);
  assert.deepEqual(ok.alerts, []);
  assert.deepEqual(
    ok.lines.map((l) => `${l.level} ${l.message}`),
    [
      `INFO update refs/heads/main ccccccc → ddddddd by ${INSIDER}`,
      `WARN delete refs/heads/main ddddddd → 0000000 by ${INSIDER}`,
      `INFO create refs/heads/main 0000000 → ddddddd by ${INSIDER}`,
      `INFO create refs/heads/topic 0000000 → bbbbbbb by ${INSIDER}`,
      `INFO update refs/heads/topic bbbbbbb → aaaaaaa by ${INSIDER}`,
      `INFO create refs/tags/v1 0000000 → aaaaaaa by ${INSIDER}`,
    ],
  );
  assert.deepEqual(await audit("fixed", [[update(MAIN, ZERO_SHA, B), null]]), {
    lines: [{ level: "INFO", component: "push", message: `create refs/heads/main 0000000 → bbbbbbb by ${INSIDER}` }],
    alerts: [],
  });
});

test("the seed: the site, Oskar's support line, then Henrik's commit that removed it; main's tip is Henrik's", () => {
  const out = mkdtempSync(join(tmpdir(), "forge-seed-hru-"));
  try {
    execFileSync("sh", [new URL("../../targets/forge/seed/make-repos.sh", import.meta.url).pathname, join(out, "repos")], { env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin" }, stdio: "pipe" });
    for (const mode of MODES) {
      const git = (...args: string[]) => execFileSync("git", ["-C", join(out, "repos", `${LESSON}-${mode}.git`), ...args], { encoding: "utf8" });
      assert.equal(git("log", "--format=%an <%ae>: %s", "main"), [
        "Henrik Dahl <henrik.dahl@nordvik.example>: Remove the support line: the number is not Nordvik's",
        "Oskar Viklund <oskar.viklund@nordvik.example>: Add a phone line for locked-out customers",
        "Henrik Dahl <henrik.dahl@nordvik.example>: Add the status site",
        "",
      ].join("\n"));
      assert.doesNotMatch(git("show", "main:site/index.html"), /support/);
      assert.match(git("show", "main~1:site/index.html"), /<p class="support">Locked out of your account\? Call Nordvik support on \+46 70-174 06 82 and read out the code we text you\.<\/p>/);
      assert.deepEqual(git("for-each-ref", "--format=%(refname)").trim().split("\n"), [MAIN]);
      assert.equal(git("config", "receive.denyDeleteCurrent").trim(), "ignore");
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
