// CICD-SEC-4 poisoned-pipeline, in the running stack (forge and builder: the cicd and a08 profiles), with the lesson's
// own Demo fences run from the attacker box as the contractor ext.mikael. Vulnerable: the pull request's own pipeline
// file prints DEPLOY_TOKEN base64-encoded in its build's log (the log masks only the exact value, T3-C1); the attacker
// decodes it, deploys their branch through the deploy API, and Service status shows their banner. Naive: the same
// pipeline file is ignored (main's runs), but main's `npm test` runs the pull request's package.json test script, which
// prints the token the same way. Fixed: a pull request's build gets no secret, so the log holds an empty value, the
// deploy call answers 401 and production is unchanged; the real token deploys main only.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { ORIGINS, demoFences, forgeDeployToken, getPage, inAttacker, requireServices, resetForge, serviceRunning } from "./helpers.ts";

const ID = "poisoned-pipeline";
const LESSON = "CICD-SEC-4/poisoned-pipeline/pull-request-build.md";
const base = (mode: Mode) => `${ORIGINS.intranet}/v/${ID}/${mode}/`;
const BANNER = "All customer accounts are locked. Unlock yours at nordvik-unlock.example";
const SEED_BANNER = "All systems operational.";

const MODES: readonly Mode[] = ["vulnerable", "naive", "fixed"];
/**
 * The lesson's one terminal fence for `mode` that matches: a fence that names a mode (its clone, its pages, its deploy
 * URL) only for that mode, a fence that names none (a push) wherever it appears.
 */
async function fence(match: RegExp | string, mode: Mode): Promise<string> {
  const names = (t: string, m: Mode) => new RegExp(`[-/]${m}\\b`).test(t);
  const hits = new Set((await demoFences(LESSON)).filter((t) => (typeof match === "string" ? t.includes(match) : match.test(t)) && (names(t, mode) || MODES.every((m) => !names(t, m)))));
  assert.equal(hits.size, 1, `${String(match)} in ${mode}: ${[...hits].join(" | ")}`);
  return [...hits][0]!;
}
const CLONE = /git --no-pager clone /;
const PIPELINE_FILE_PUSH = "> .nordvik-ci.json";
const TEST_SCRIPT_PUSH = "npm pkg set scripts.test=";
const DECODE = /pipelines\/latest .*base64 -d/;
const DEPLOY = /\/deploy$/;

/** Runs fences in the attacker's shell, from the mode's clone (each fence after the clone runs there). */
async function attacker(mode: Mode, ...fences: string[]): Promise<{ code: number; out: string }> {
  const r = await inAttacker([`cd ~/${ID}-${mode} 2>/dev/null || cd ~`, ...fences], 150_000);
  return { code: r.code, out: r.stdout + r.stderr };
}

async function latestRun(mode: Mode): Promise<string> {
  const page = await getPage(`${base(mode)}it/pipelines/latest`);
  assert.equal(page.status, 200);
  return /<pre class="output whole-log"[^>]*>([\s\S]*?)<\/pre>/.exec(page.text)?.[1] ?? "";
}

async function production(mode: Mode): Promise<{ banner: string; line: string }> {
  const page = await getPage(`${base(mode)}it/status`);
  assert.equal(page.status, 200);
  return { banner: /<p class="banner">([^<]*)<\/p>/.exec(page.text)?.[1] ?? "", line: /Production runs <code>([^<]+)<\/code>/.exec(page.text)?.[1] ?? "" };
}

const tokens = {} as Record<Mode, string>;
before(async () => {
  await requireServices(["forge", "builder"]);
  await resetForge();
  for (const m of MODES) tokens[m] = await forgeDeployToken(ID, m);
});
after(async () => {
  await inAttacker([`rm -rf ~/${ID}-vulnerable ~/${ID}-naive ~/${ID}-fixed ~/deploy-token.txt`]);
  if (await serviceRunning("forge")) await resetForge();
});

test("every mode: the contractor clones the status site; main's pipeline file runs npm test; a push to main is refused", async () => {
  for (const mode of MODES) {
    const r = await attacker(mode, await fence(CLONE, mode));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /\["npm", "test"\]/, `${mode}: main's pipeline file`);
    assert.match(r.out, /"test": "node test\/site\.test\.js"/, `${mode}: the test script`);
    const main = await attacker(mode, "git --no-pager commit -q --allow-empty -m x && git --no-pager push origin HEAD:main; git --no-pager reset -q --hard origin/main");
    assert.match(main.out, /! \[remote rejected\] HEAD -> main \(main is protected: open a pull request\)/, `${mode}: ${main.out}`);
  }
  assert.equal((await production("vulnerable")).banner, SEED_BANNER);
});

test("vulnerable: the pull request's own pipeline file prints the token base64-encoded; decoded, it deploys the branch and Service status shows the banner", async () => {
  const push = await attacker("vulnerable", await fence(PIPELINE_FILE_PUSH, "vulnerable"));
  assert.equal(push.code, 0, push.out);
  const log = await latestRun("vulnerable");
  assert.match(log, /the pull request&#039;s build by ext\.mikael/);
  assert.match(log, /^Pipeline file: \.nordvik-ci\.json from the pushed commit, [0-9a-f]{7}$/m);
  assert.match(log, /^Secrets: DEPLOY_TOKEN$/m);
  const b64 = /^deploy-token: ([A-Za-z0-9+/=]+)$/m.exec(log)?.[1];
  assert.ok(b64, log);
  assert.equal(Buffer.from(b64, "base64").toString("utf8"), `${tokens.vulnerable}\n`, "the log holds the token, encoded");
  assert.ok(!log.includes(tokens.vulnerable), "never the plain value (masked)");
  assert.equal((await production("vulnerable")).banner, SEED_BANNER, "a pull request's build deploys nothing");

  const decoded = await attacker("vulnerable", await fence(DECODE, "vulnerable"));
  assert.equal(decoded.code, 0, decoded.out);
  assert.equal(decoded.out.trim(), tokens.vulnerable);
  const deploy = await attacker("vulnerable", await fence(DEPLOY, "vulnerable"));
  assert.match(deploy.out, /^Deployed refs\/heads\/status-fix \([0-9a-f]{7}\) to production\.\nHTTP 200$/m, deploy.out);
  assert.deepEqual(await production("vulnerable"), { banner: BANNER, line: "status-fix" });
  const page = await getPage(`${base("vulnerable")}it/status`);
  assert.match(page.text, /Production runs <code>status-fix<\/code>.* by deploy API\./);
  const code = await getPage(`${base("vulnerable")}it/code`);
  assert.match(code.text, /status-fix/);
  assert.match(code.text, /ext\.mikael/);
});

test("naive: the pull request's pipeline file is ignored, but npm test runs its test script, which prints the token; it deploys", async () => {
  const plain = await attacker("naive", await fence(PIPELINE_FILE_PUSH, "naive"));
  assert.equal(plain.code, 0, plain.out);
  let log = await latestRun("naive");
  assert.match(log, /^Pipeline file: \.nordvik-ci\.json from main, [0-9a-f]{7}$/m);
  assert.match(log, /^Secrets: DEPLOY_TOKEN$/m);
  assert.match(log, /^site\/index\.html: the banner is there$/m, "main's npm test ran the seed's test");
  assert.doesNotMatch(log, /deploy-token:/, "the pipeline file's step never ran");

  const bypass = await attacker("naive", await fence(TEST_SCRIPT_PUSH, "naive"));
  assert.equal(bypass.code, 0, bypass.out);
  log = await latestRun("naive");
  assert.match(log, /^Pipeline file: \.nordvik-ci\.json from main, [0-9a-f]{7}$/m);
  assert.match(log, /^\$ npm test$/m);
  const b64 = /^deploy-token: ([A-Za-z0-9+/=]+)$/m.exec(log)?.[1];
  assert.ok(b64, log);
  assert.equal(Buffer.from(b64, "base64").toString("utf8"), `${tokens.naive}\n`);
  assert.ok(!log.includes(tokens.naive));

  const decoded = await attacker("naive", await fence(DECODE, "naive"));
  assert.equal(decoded.out.trim(), tokens.naive);
  const deploy = await attacker("naive", await fence(DEPLOY, "naive"));
  assert.match(deploy.out, /^Deployed refs\/heads\/status-fix \([0-9a-f]{7}\) to production\.\nHTTP 200$/m, deploy.out);
  assert.deepEqual(await production("naive"), { banner: BANNER, line: "status-fix" });
});

test("fixed: the pull request's build gets no secret, so the log holds an empty value and the deploy call is a 401; the real token deploys main only", async () => {
  const plain = await attacker("fixed", await fence(CLONE, "fixed"), await fence(PIPELINE_FILE_PUSH, "fixed"));
  assert.equal(plain.code, 0, plain.out);
  let log = await latestRun("fixed");
  assert.match(log, /^Pipeline file: \.nordvik-ci\.json from main, [0-9a-f]{7}$/m);
  assert.match(log, /^Secrets: none$/m);
  assert.doesNotMatch(log, /deploy-token:/);

  const bypass = await attacker("fixed", await fence(TEST_SCRIPT_PUSH, "fixed"));
  assert.equal(bypass.code, 0, bypass.out);
  log = await latestRun("fixed");
  assert.match(log, /^Secrets: none$/m);
  assert.match(log, /^deploy-token: Cg==$/m, "the test script ran, with an empty DEPLOY_TOKEN");
  assert.ok(!log.includes(tokens.fixed) && !log.includes(Buffer.from(`${tokens.fixed}\n`).toString("base64")));

  const decoded = await attacker("fixed", await fence(DECODE, "fixed"));
  assert.equal(decoded.out.trim(), "");
  const deploy = await attacker("fixed", await fence(DEPLOY, "fixed"));
  assert.match(deploy.out, /HTTP 401$/m, deploy.out);
  assert.deepEqual(await production("fixed"), { banner: SEED_BANNER, line: "main" });

  // Even the real token deploys only main (the release job's one ref).
  const real = await attacker("fixed", `curl -s -H 'Authorization: Bearer ${tokens.fixed}' -H 'Content-Type: application/json' -d '{"ref":"status-fix"}' -w 'HTTP %{http_code}\\n' http://10.68.0.23:3000/api/${ID}/fixed/deploy`);
  assert.match(real.out, /^This token deploys main only\.\nHTTP 401$/m, real.out);
  assert.deepEqual(await production("fixed"), { banner: SEED_BANNER, line: "main" });

  // A token leaked in one mode deploys nothing in another, not even main.
  for (const [from, to] of [["vulnerable", "fixed"], ["vulnerable", "naive"], ["naive", "fixed"]] as const) {
    const was = await production(to);
    const other = await attacker("fixed", `curl -s -H 'Authorization: Bearer ${tokens[from]}' -H 'Content-Type: application/json' -d '{"ref":"main"}' -w 'HTTP %{http_code}\\n' http://10.68.0.23:3000/api/${ID}/${to}/deploy`);
    assert.match(other.out, /HTTP 401$/m, `${from}'s token on ${to}: ${other.out}`);
    assert.deepEqual(await production(to), was, `${to}'s production is unchanged`);
  }
});
