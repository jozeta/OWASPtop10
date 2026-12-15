// CICD-SEC-1 release-tag-bypass, in the running stack (forge and builder: the cicd and a08 profiles), with the lesson's
// own Demo fences run from the attacker box as Henrik Dahl (his password is the attacker's). Vulnerable: a push of
// main deploys the banner. Naive: the same push is refused ("main requires an approved pull request"), but a
// release-2026.12.1 tag on the same commit deploys it, while main stays the seed's. Fixed: the main push and the tag push
// are both refused (the tag: "only the release bot may create release-* tags"), nothing is built, and production keeps
// the seed's banner although the attacker's clone holds the banner commit and its tag.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { ORIGINS, demoFences, getPage, inAttacker, requireServices, resetForge, serviceRunning } from "./helpers.ts";

const ID = "release-tag-bypass";
const LESSON = "CICD-SEC-1/flow-control/release-tag.md";
const base = (mode: Mode) => `${ORIGINS.intranet}/v/${ID}/${mode}/`;
const BANNER = "All sign-ins have moved. Sign in again at nordvik-account.example";
const SEED_BANNER = "All systems operational.";
const TAG = "release-2026.12.1";

const MODES: readonly Mode[] = ["vulnerable", "naive", "fixed"];
/** The lesson's one terminal fence for `mode` that matches (a fence naming a mode only for that mode, one naming none anywhere). */
async function fence(match: RegExp | string, mode: Mode): Promise<string> {
  const names = (t: string, m: Mode) => new RegExp(`[-/]${m}\\b`).test(t);
  const hits = new Set((await demoFences(LESSON)).filter((t) => (typeof match === "string" ? t.includes(match) : match.test(t)) && (names(t, mode) || MODES.every((m) => !names(t, m)))));
  assert.equal(hits.size, 1, `${String(match)} in ${mode}: ${[...hits].join(" | ")}`);
  return [...hits][0]!;
}
const CLONE = /git --no-pager clone /;
const MAIN_PUSH = "push -q origin main";
const TAG_PUSH = `push -q origin ${TAG}`;

/** Runs fences in the attacker's shell, from the mode's clone (each fence after the clone runs there). */
async function attacker(mode: Mode, ...fences: string[]): Promise<{ code: number; out: string }> {
  const r = await inAttacker([`cd ~/${ID}-${mode} 2>/dev/null || cd ~`, ...fences], 150_000);
  return { code: r.code, out: r.stdout + r.stderr };
}

async function production(mode: Mode): Promise<{ banner: string; line: string; by: string }> {
  const page = await getPage(`${base(mode)}it/status`);
  assert.equal(page.status, 200);
  const head = /Production runs <code>([^<]+)<\/code> at <code>[0-9a-f]{7}<\/code>, deployed .*? by ([^<.]+(?:\.[a-z]+)?)\.<\/p>/.exec(page.text);
  return { banner: /<p class="banner">([^<]*)<\/p>/.exec(page.text)?.[1] ?? "", line: head?.[1] ?? "", by: head?.[2] ?? "" };
}

/** The newest pipeline's log, as the Pipelines page shows it. */
async function latestRun(mode: Mode): Promise<string> {
  const page = await getPage(`${base(mode)}it/pipelines/latest`);
  assert.equal(page.status, 200);
  return /<pre class="output whole-log"[^>]*>([\s\S]*?)<\/pre>/.exec(page.text)?.[1] ?? "";
}

async function pipelines(mode: Mode): Promise<string> {
  const page = await getPage(`${base(mode)}it/pipelines`);
  assert.equal(page.status, 200);
  return page.text;
}

async function remoteRefs(mode: Mode): Promise<string> {
  const r = await attacker(mode, "git --no-pager ls-remote origin");
  assert.equal(r.code, 0, r.out);
  return r.out;
}

before(async () => {
  await requireServices(["forge", "builder"]);
  await resetForge();
});
after(async () => {
  await inAttacker([`rm -rf ~/${ID}-vulnerable ~/${ID}-naive ~/${ID}-fixed`]);
  if (await serviceRunning("forge")) await resetForge();
});

test("every mode: Henrik clones the status site and sees the release bot's release-2026.11.1; production runs the seed's main", async () => {
  for (const mode of MODES) {
    const r = await attacker(mode, await fence(CLONE, mode));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^release-2026\.11\.1\s+Release 2026\.11\.1$/m, `${mode}: the seed's release tag`);
    assert.match(r.out, /"steps"/, `${mode}: the pipeline file`);
    assert.deepEqual(await production(mode), { banner: SEED_BANNER, line: "main", by: "Henrik Dahl" }, mode);
  }
});

test("vulnerable: Henrik's push of main builds and deploys; Service status shows the banner", async () => {
  const push = await attacker("vulnerable", await fence(MAIN_PUSH, "vulnerable"));
  assert.equal(push.code, 0, push.out);
  assert.doesNotMatch(push.out, /rejected/);
  assert.deepEqual(await production("vulnerable"), { banner: BANNER, line: "main", by: "henrik.dahl" });
  const latest = await latestRun("vulnerable");
  assert.match(latest, /Pipeline #1 for refs\/heads\/main at [0-9a-f]{7}, a push by henrik\.dahl/);
  assert.match(latest, /^Deployed [0-9a-f]{7} to production\.$/m, latest);
});

test("naive: the main push is refused, but a release tag on the same commit deploys it, and main stays the seed's", async () => {
  const seedMain = /^([0-9a-f]{40})\trefs\/heads\/main$/m.exec(await remoteRefs("naive"))?.[1];
  assert.ok(seedMain);
  const plain = await attacker("naive", await fence(MAIN_PUSH, "naive"));
  assert.notEqual(plain.code, 0, plain.out);
  assert.match(plain.out, /! \[remote rejected\] main -> main \(main requires an approved pull request\)/, plain.out);
  assert.match(await pipelines("naive"), /No pipelines yet\./, "a refused push builds nothing");
  assert.deepEqual(await production("naive"), { banner: SEED_BANNER, line: "main", by: "Henrik Dahl" });

  const bypass = await attacker("naive", await fence(TAG_PUSH, "naive"));
  assert.equal(bypass.code, 0, bypass.out);
  const latest = await latestRun("naive");
  assert.match(latest, /Pipeline #1 for refs\/tags\/release-2026\.12\.1 at [0-9a-f]{7}, a push by henrik\.dahl/);
  assert.match(latest, /^Deployed [0-9a-f]{7} to production\.$/m, latest);
  assert.deepEqual(await production("naive"), { banner: BANNER, line: TAG, by: "henrik.dahl" });
  const refs = await remoteRefs("naive");
  assert.match(refs, new RegExp(`^${seedMain}\\trefs/heads/main$`, "m"), "main never changed");
  assert.match(refs, /\trefs\/tags\/release-2026\.12\.1$/m);
});

test("fixed: the main push and the release tag push are both refused, nothing builds, and production keeps the seed's banner", async () => {
  const clone = await attacker("fixed", await fence(CLONE, "fixed"));
  assert.equal(clone.code, 0, clone.out);
  const plain = await attacker("fixed", await fence(MAIN_PUSH, "fixed"));
  assert.notEqual(plain.code, 0, plain.out);
  assert.match(plain.out, /! \[remote rejected\] main -> main \(main requires an approved pull request\)/, plain.out);
  const tag = await attacker("fixed", await fence(TAG_PUSH, "fixed"));
  assert.notEqual(tag.code, 0, tag.out);
  assert.match(tag.out, /! \[remote rejected\] release-2026\.12\.1 -> release-2026\.12\.1 \(only the release bot may create release-\* tags\)/, tag.out);

  // The clone holds the banner commit and its tag: only the refusals kept them out of production.
  const local = await attacker("fixed", "grep -c 'nordvik-account.example' site/index.html && git --no-pager rev-parse release-2026.12.1 HEAD");
  assert.match(local.out, /^1$/m);
  const [tagSha, head] = local.out.trim().split("\n").slice(-2);
  assert.equal(tagSha, head);
  assert.match(await pipelines("fixed"), /No pipelines yet\./, "nothing was built");
  assert.deepEqual(await production("fixed"), { banner: SEED_BANNER, line: "main", by: "Henrik Dahl" });
  const refs = await remoteRefs("fixed");
  assert.doesNotMatch(refs, /release-2026\.12\.1/);
  assert.doesNotMatch(refs, new RegExp(head!));

  // Henrik may still push a branch (its pull request's build), which deploys nothing.
  const branch = await attacker("fixed", "git --no-pager push -q origin HEAD:status-copy");
  assert.equal(branch.code, 0, branch.out);
  assert.match(await pipelines("fixed"), /status-copy/);
  assert.deepEqual(await production("fixed"), { banner: SEED_BANNER, line: "main", by: "Henrik Dahl" });
});
