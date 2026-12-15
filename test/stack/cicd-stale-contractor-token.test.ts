// CICD-SEC-2 stale-contractor-token, in the running stack (forge and builder: the cicd and a08 profiles), with the
// lesson's own Demo fences run from the attacker box with the sold laptop's files (/opt/leaks/jonas-laptop/<mode>/).
// Vulnerable: the saved password of ext.jonas, offboarded in October, clones and pushes main, and the banner deploys.
// Naive: the password is refused ("This account is disabled.", a 403), but the laptop's personal access token clones,
// pushes and deploys. Fixed: both are refused (the token "was revoked"), the token line's push never runs, nothing is
// built and production keeps the seed's banner.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { ORIGINS, demoFences, getPage, inAttacker, requireServices, resetForge, serviceRunning } from "./helpers.ts";

const ID = "stale-contractor-token";
const LESSON = "CICD-SEC-2/identity/stale-token.md";
const base = (mode: Mode) => `${ORIGINS.intranet}/v/${ID}/${mode}/`;
const BANNER = "Nordvik accounts are moving. Confirm yours at nordvik-verify.example";
const SEED_BANNER = "All systems operational.";
const SEED = { banner: SEED_BANNER, line: "main", by: "Henrik Dahl" };

const MODES: readonly Mode[] = ["vulnerable", "naive", "fixed"];
/** The lesson's one terminal fence for `mode` that matches (a fence naming a mode only for that mode, one naming none anywhere). */
async function fence(match: RegExp | string, mode: Mode): Promise<string> {
  const names = (t: string, m: Mode) => new RegExp(`[-/]${m}\\b`).test(t);
  const hits = new Set((await demoFences(LESSON)).filter((t) => (typeof match === "string" ? t.includes(match) : match.test(t)) && (names(t, mode) || MODES.every((m) => !names(t, m)))));
  assert.equal(hits.size, 1, `${String(match)} in ${mode}: ${[...hits].join(" | ")}`);
  return [...hits][0]!;
}
const LAPTOP = /^cd \/opt\/leaks\/jonas-laptop\//;
const PASSWORD_CLONE = "-c credential.helper=store";
const TOKEN_PUSH = "$(cat ~/jonas-token)";
const PUSH = /^sed -i .* push -q origin main$/;

/** Runs fences in the attacker's shell, from the mode's clone when there is one. */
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

/** git's answer to a sign-in the forge refused with a reason: the reason as `remote:`, then the 403. */
function refused(out: string, reason: string): void {
  assert.match(out, new RegExp(`^remote: ${reason.replace(/\./g, "\\.")}$`, "m"), out);
  assert.match(out, /The requested URL returned error: 403/, out);
}

before(async () => {
  await requireServices(["forge", "builder"]);
  await resetForge();
});
after(async () => {
  await inAttacker([`rm -rf ~/${ID}-vulnerable ~/${ID}-naive ~/${ID}-fixed ~/jonas-token ~/.git-credentials`]);
  if (await serviceRunning("forge")) await resetForge();
});

test("every mode: the laptop holds a saved password and a token, read-only; production runs the seed's main", async () => {
  for (const mode of MODES) {
    const look = await inAttacker([`cd /opt/leaks/jonas-laptop/${mode} && ls -A && cat .gitconfig .git-credentials .config/nordvik/token && test ! -w .git-credentials && test ! -w .`]);
    assert.equal(look.code, 0, look.stdout + look.stderr);
    assert.match(look.stdout, /^\.config\n\.git-credentials\n\.gitconfig$/m);
    assert.match(look.stdout, /^\thelper = store$/m);
    assert.match(look.stdout, /^http:\/\/ext\.jonas:[^@\s]+@10\.68\.0\.23:3000$/m);
    assert.match(look.stdout, /^DEMO-PAT-JONAS-[0-9A-F]{16}-NOT-REAL$/m);
    assert.deepEqual(await production(mode), SEED, mode);
  }
  const shown = await attacker("vulnerable", await fence(LAPTOP, "vulnerable"));
  assert.equal(shown.code, 0, shown.out);
  assert.match(shown.out, /ext\.jonas:blabarsris-Molo-34/, "the stage's highlight is printed by the step");
});

test("vulnerable: the saved password clones and pushes main as ext.jonas, and the banner deploys", async () => {
  const clone = await attacker("vulnerable", await fence(PASSWORD_CLONE, "vulnerable"));
  assert.equal(clone.code, 0, clone.out);
  assert.match(clone.out, /^Henrik Dahl: Remove Jonas from MAINTAINERS: his contract ended$/m);
  assert.match(clone.out, /^Jonas Berg: Show when the status was last checked$/m);
  const push = await attacker("vulnerable", await fence(PUSH, "vulnerable"));
  assert.equal(push.code, 0, push.out);
  assert.doesNotMatch(push.out, /rejected|error/);
  assert.deepEqual(await production("vulnerable"), { banner: BANNER, line: "main", by: "ext.jonas" });
  const latest = await latestRun("vulnerable");
  assert.match(latest, /Pipeline #1 for refs\/heads\/main at [0-9a-f]{7}, a push by ext\.jonas/);
  assert.match(latest, /^Deployed [0-9a-f]{7} to production\.$/m, latest);
});

test("naive: the password is refused as disabled, but the laptop's token clones, pushes and deploys", async () => {
  const plain = await attacker("naive", await fence(PASSWORD_CLONE, "naive"));
  assert.notEqual(plain.code, 0, plain.out);
  refused(plain.out, "This account is disabled.");
  assert.doesNotMatch(plain.out, /Remove Jonas/, "nothing was cloned");
  const none = await inAttacker([`test ! -e ~/${ID}-naive`]);
  assert.equal(none.code, 0, "no clone was made");
  assert.match(await pipelines("naive"), /No pipelines yet\./);
  assert.deepEqual(await production("naive"), SEED);

  const bypass = await attacker("naive", await fence(TOKEN_PUSH, "naive"));
  assert.equal(bypass.code, 0, bypass.out);
  assert.doesNotMatch(bypass.out, /rejected|error/);
  const latest = await latestRun("naive");
  assert.match(latest, /Pipeline #1 for refs\/heads\/main at [0-9a-f]{7}, a push by ext\.jonas/);
  assert.match(latest, /^Deployed [0-9a-f]{7} to production\.$/m, latest);
  assert.deepEqual(await production("naive"), { banner: BANNER, line: "main", by: "ext.jonas" });
});

test("fixed: the password is refused as disabled and the token as revoked; nothing is pushed or built, production unchanged", async () => {
  const plain = await attacker("fixed", await fence(PASSWORD_CLONE, "fixed"));
  assert.notEqual(plain.code, 0, plain.out);
  refused(plain.out, "This account is disabled.");
  const token = await attacker("fixed", await fence(TOKEN_PUSH, "fixed"));
  assert.notEqual(token.code, 0, token.out);
  refused(token.out, "This token was revoked.");
  assert.doesNotMatch(token.out, /Update the status banner|main -> main/, "the push after the clone never ran");
  const none = await inAttacker([`test ! -e ~/${ID}-fixed`]);
  assert.equal(none.code, 0, "no clone was made");
  assert.match(await pipelines("fixed"), /No pipelines yet\./, "nothing was built");
  assert.deepEqual(await production("fixed"), SEED);

  // The other modes' laptop secrets are no secrets here: a plain 401, not the 403 of a known, refused account.
  for (const other of ["vulnerable", "naive"] as const) {
    const r = await inAttacker([`curl -s -o /dev/null -w '%{http_code}' -u "ext.jonas:$(cat /opt/leaks/jonas-laptop/${other}/.config/nordvik/token)" 'http://10.68.0.23:3000/${ID}/fixed.git/info/refs?service=git-upload-pack'`]); // secret-scan:allow -- the user's secret is read from the laptop's file, none is written here
    assert.equal(r.stdout, "401", `${other}'s token on fixed`);
  }
});
