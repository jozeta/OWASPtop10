// CICD-SEC-10 history-rewrite-unlogged, in the running stack (forge and builder: the cicd and a08 profiles), with the
// lesson's own Demo fences run from the attacker box as the insider oskar.viklund. Every mode lets main be rewritten
// (ruling S-6) and production deploys it, so Oskar's support line is back on Service status each time; what differs is
// the Audit log (Nordvik Ops · Logs at ops/logs, read through opsLog as the room sees it, rule R4).
// Vulnerable: a force push leaves "No log entries." and no alert. Naive: the force push gives a "Force push" line and
// alert, but deleting main and pushing it again gives nothing. Fixed: both give the old → new lines with the actor and
// the alert "History of main was rewritten".
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { ORIGINS, demoFences, getPage, inAttacker, opsLog, requireServices, resetForge, serviceRunning } from "./helpers.ts";

const ID = "history-rewrite-unlogged";
const LESSON = "CICD-SEC-10/logging/history-rewrite.md";
const base = (mode: Mode) => `${ORIGINS.intranet}/v/${ID}/${mode}/`;
const INSIDER = "oskar.viklund";
const SUPPORT = "Locked out of your account? Call Nordvik support on +46 70-174 06 82 and read out the code we text you.";
const REWRITTEN = "History of main was rewritten";

const MODES: readonly Mode[] = ["vulnerable", "naive", "fixed"];
/** The lesson's one terminal fence for `mode` that matches (a fence naming a mode only for that mode, one naming none anywhere). */
async function fence(match: RegExp | string, mode: Mode): Promise<string> {
  const names = (t: string, m: Mode) => new RegExp(`[-/]${m}\\b`).test(t);
  const hits = new Set((await demoFences(LESSON)).filter((t) => (typeof match === "string" ? t.includes(match) : match.test(t)) && (names(t, mode) || MODES.every((m) => !names(t, m)))));
  assert.equal(hits.size, 1, `${String(match)} in ${mode}: ${[...hits].join(" | ")}`);
  return [...hits][0]!;
}
const CLONE = "git --no-pager clone";
const FORCE = "push -q --force origin main";
const DELETE_AND_PUSH = "push -q origin :main && git --no-pager push -q origin main";

/** Runs fences in the attacker's shell, from the mode's clone when there is one. */
async function attacker(mode: Mode, ...fences: string[]): Promise<{ code: number; out: string }> {
  const r = await inAttacker([`cd ~/${ID}-${mode} 2>/dev/null || cd ~`, ...fences], 150_000);
  return { code: r.code, out: r.stdout + r.stderr };
}

interface Production {
  banner: string;
  support: string;
  sha: string;
  by: string;
}
async function production(mode: Mode): Promise<Production> {
  const page = await getPage(`${base(mode)}it/status`);
  assert.equal(page.status, 200);
  const head = /Production runs <code>main<\/code> at <code>([0-9a-f]{7})<\/code>, deployed .*? by ([^<]+?)\.<\/p>/.exec(page.text);
  return {
    banner: /<p class="banner">([^<]*)<\/p>/.exec(page.text)?.[1] ?? "",
    support: /<p class="support">([^<]*)<\/p>/.exec(page.text)?.[1] ?? "",
    sha: head?.[1] ?? "",
    by: head?.[2] ?? "",
  };
}

/** The Audit log's lines without their time stamps (`<level> <source>: <component>: <message>`), and its alerts. */
async function auditLog(mode: Mode): Promise<{ lines: string[]; alerts: { title: string; detail: string }[] }> {
  const view = await opsLog("intranet", ID, mode);
  return {
    lines: view.lines.map((l) => {
      const m = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ (.*)$/.exec(l);
      assert.ok(m, `a timed line: ${l}`);
      return m[1]!;
    }),
    alerts: view.alerts.map(({ title, detail }) => ({ title, detail })),
  };
}

/** Clones the mode's repository with the lesson's fence; main's tip (Henrik's removal) and the commit under it (Oskar's line). */
async function cloneAndRead(mode: Mode): Promise<{ henrik: string; oskar: string }> {
  const clone = await attacker(mode, await fence(CLONE, mode));
  assert.equal(clone.code, 0, clone.out);
  assert.match(clone.out, /^[0-9a-f]{7} Henrik Dahl: Remove the support line: the number is not Nordvik's$/m);
  assert.match(clone.out, /^[0-9a-f]{7} Oskar Viklund: Add a phone line for locked-out customers$/m);
  const shas = await attacker(mode, "git --no-pager log -2 --abbrev=7 --format=%h");
  assert.equal(shas.code, 0, shas.out);
  const [henrik, oskar] = shas.out.trim().split("\n");
  assert.match(henrik ?? "", /^[0-9a-f]{7}$/);
  assert.match(oskar ?? "", /^[0-9a-f]{7}$/);
  return { henrik: henrik!, oskar: oskar! };
}

/** Runs a rewrite fence: it exits 0 with nothing refused, and production now runs Oskar's commit, by him. */
async function rewrite(mode: Mode, how: string, oskar: string): Promise<void> {
  const push = await attacker(mode, await fence(how, mode));
  assert.equal(push.code, 0, push.out);
  assert.doesNotMatch(push.out, /rejected|error|fatal/, push.out);
  assert.deepEqual(await production(mode), { banner: "All systems operational.", support: SUPPORT, sha: oskar, by: INSIDER }, `${mode}: Oskar's line is in production`);
}

before(async () => {
  await requireServices(["forge", "builder"]);
  await resetForge();
});
after(async () => {
  await inAttacker([`rm -rf ~/${ID}-vulnerable ~/${ID}-naive ~/${ID}-fixed`]);
  if (await serviceRunning("forge")) await resetForge();
});

test("every mode: production runs Henrik's main without the support line, the Audit log is empty, and the clone prints the step's highlight", async () => {
  for (const mode of MODES) {
    const p = await production(mode);
    assert.equal(p.banner, "All systems operational.", mode);
    assert.equal(p.support, "", `${mode}: no support line`);
    assert.equal(p.by, "Henrik Dahl", mode);
    assert.deepEqual(await auditLog(mode), { lines: [], alerts: [] }, mode);
  }
  const { henrik } = await cloneAndRead("vulnerable");
  assert.equal((await production("vulnerable")).sha, henrik, "production runs main's tip");
  const shown = await attacker("vulnerable", "git --no-pager log -1 --format='%s'");
  assert.equal(shown.out.trim(), "Remove the support line: the number is not Nordvik's", "the highlight is the output's, not the command's");
});

test("vulnerable: the force push puts Oskar's line back in production, and the Audit log says nothing at all", async () => {
  await resetForge();
  const { oskar } = await cloneAndRead("vulnerable");
  await rewrite("vulnerable", FORCE, oskar);
  const page = await getPage(`${base("vulnerable")}ops/logs`);
  assert.match(page.text, /<pre class="ops-lines ops-empty">No log entries\.<\/pre>/);
  assert.match(page.text, /<p class="ops-empty">No alerts\.<\/p>/);
  assert.deepEqual(await auditLog("vulnerable"), { lines: [], alerts: [] });
});

test("naive: a plain force push is a Force push alert", async () => {
  await resetForge();
  const { henrik, oskar } = await cloneAndRead("naive");
  await rewrite("naive", FORCE, oskar);
  assert.deepEqual(await auditLog("naive"), {
    lines: [`WARN forge: push: force push to refs/heads/main ${henrik} → ${oskar} by ${INSIDER}`],
    alerts: [{ title: "Force push", detail: `${INSIDER} force-pushed refs/heads/main (${henrik} → ${oskar})` }],
  });
});

test("naive: deleting main and pushing it again rewrites it too, and the Audit log stays empty", async () => {
  await resetForge();
  const { oskar } = await cloneAndRead("naive");
  await rewrite("naive", DELETE_AND_PUSH, oskar);
  assert.deepEqual(await auditLog("naive"), { lines: [], alerts: [] });
});

test("fixed: the force push and the delete with a new main are both logged old → new with the actor, and both alert", async () => {
  await resetForge();
  let { henrik, oskar } = await cloneAndRead("fixed");
  await rewrite("fixed", FORCE, oskar);
  assert.deepEqual(await auditLog("fixed"), {
    lines: [`WARN forge: push: update refs/heads/main ${henrik} → ${oskar} by ${INSIDER}, not a fast-forward of ${henrik}`],
    alerts: [{ title: REWRITTEN, detail: `${INSIDER} set main to ${oskar}; ${henrik} is no longer in its history` }],
  });

  await resetForge();
  ({ henrik, oskar } = await cloneAndRead("fixed"));
  await rewrite("fixed", DELETE_AND_PUSH, oskar);
  assert.deepEqual(await auditLog("fixed"), {
    lines: [
      `WARN forge: push: delete refs/heads/main ${henrik} → 0000000 by ${INSIDER}`,
      `WARN forge: push: create refs/heads/main 0000000 → ${oskar} by ${INSIDER}, not a fast-forward of ${henrik}`,
    ],
    alerts: [{ title: REWRITTEN, detail: `${INSIDER} set main to ${oskar}; ${henrik} is no longer in its history` }],
  });
});
