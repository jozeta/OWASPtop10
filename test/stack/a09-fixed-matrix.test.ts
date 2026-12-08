// The A09 evidence matrix (Task 8): every lesson's Vulnerable and Naive payloads (a09-payloads.ts, the lessons' own
// fences) aimed at its Fixed mode. A09's rule is evidence, not refusal: Fixed lets the attack run and the viewer shows the
// specific line and alert for each payload (lessons 1, 4, 5); for secrets and injection Fixed's log holds no secret, no
// token and no forged record (lessons 2, 3), each absence next to a Vulnerable or Naive positive control that proves the
// same payload does leave its mark where the flaw is. Then a sweep over every Fixed scope: what was seen after each
// payload and what the viewers hold at the end. Every viewer is read right after its payload's own request, which has
// already written its line (nothing here waits for an asynchronous effect). The browser half (every Fixed viewer fits
// 1280×800) is the last row of test/browser/a09-logging.spec.ts.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { a09Base, closeTraceCursors, compose, demoFence, demoFences, getPage, inAttacker, opsLog, postForm, presenterApi, requireServices, resetA09Intranet, resetA09Portal, resetA09Shop } from "./helpers.ts";
import { ATTACKER_IP, ATTACK_LEAVES_NO_TRACE as SEARCH, BRUTE_FORCE_NO_ALERT as BF, LOG_INJECTION as INJ, LOGS_DELETED_AFTER_RCE as RCE, SEARCH_ALERTS, SECRETS_IN_LOGS as SECRETS, UNION_ROWS, fixedSearchLine, notProductsDetail } from "./a09-payloads.ts";

const started = Date.now();
before(async () => {
  await requireServices(["logstore"]);
  await resetA09Shop();
  await resetA09Portal();
  await resetA09Intranet();
});
after(async () => {
  console.log(`# a09 fixed matrix: ${((Date.now() - started) / 1000).toFixed(1)} s`);
  await resetA09Portal(); // Erik's own password back and no reset links left (portal-app.test.ts expects the A07 tables empty)
});
afterEach(closeTraceCursors);

type Target = "shop" | "portal" | "intranet";
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ /;
const untimed = (lines: string[]): string[] =>
  lines.map((l) => {
    assert.match(l, STAMP, l);
    return l.replace(STAMP, "");
  });

/** Every Fixed view the matrix has read (each after its payload), for the sweep. */
const observed: { what: string; lines: string[]; alerts: { title: string; detail: string }[] }[] = [];
async function fixedView(target: Target, id: string, what: string) {
  const v = await opsLog(target, id, "fixed");
  observed.push({ what, lines: v.lines, alerts: v.alerts.map(({ title, detail }) => ({ title, detail })) });
  return v;
}

async function attacker(line: string, timeoutMs = 10_000): Promise<string> {
  const r = await inAttacker([line], timeoutMs);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  return r.stdout;
}

// --- 1. attack-leaves-no-trace (shop) ---
{
  const ID = "attack-leaves-no-trace";
  const LESSON = "A09/missing-logging/attack-leaves-no-trace.md";
  test("1 attack-leaves-no-trace: every Vulnerable and Naive fence aimed at Fixed prints the hashes, and each leaves its search line and alert", async () => {
    const fences = (await demoFences(LESSON)).filter((t) => !t.includes("/fixed/"));
    assert.equal(fences.length, 3, "Vulnerable's, Naive's plain and Naive's commented fence");
    const texts = fences.map((t) => (t.includes("UNION/**/SELECT") ? SEARCH.commented : SEARCH.plain));
    // Positive control: the same payload on Vulnerable leaves nothing at all (the flaw); on Fixed it leaves evidence.
    assert.equal((await attacker(fences[0]!)).trim().split("\n").length, 3);
    assert.deepEqual(await opsLog("shop", ID, "vulnerable"), { lines: [], alerts: [] });
    for (const [i, fence] of fences.entries()) {
      const aimed = fence.replace(/\/(vulnerable|naive)\/search/, "/fixed/search");
      assert.notEqual(aimed, fence);
      assert.equal((await attacker(aimed)).trim().split("\n").length, 3, `fence ${i} prints three hashes: Fixed watches, it doesn't block`);
      const v = await fixedView("shop", ID, `${ID} payload ${i}`);
      assert.equal(v.lines.length, i + 1, v.lines.join("\n"));
      assert.equal(untimed(v.lines)[i], fixedSearchLine(texts[i]!, UNION_ROWS));
      assert.equal(v.alerts.length, i + 1, JSON.stringify(v.alerts));
      assert.deepEqual([v.alerts[i]!.title, v.alerts[i]!.detail], [SEARCH_ALERTS.notProducts, notProductsDetail(texts[i]!)]);
    }
  });
  test("1 attack-leaves-no-trace: the borrowed-name UNION, a condition that returns every product and a broken query each leave their own alert", async () => {
    const search = (q: string) => attacker(`curl -sG http://10.68.0.11:3000/v/${ID}/fixed/search --data-urlencode ${JSON.stringify(`q=${q}`)}`);
    const had = (await opsLog("shop", ID, "fixed")).alerts.length;
    await search(SEARCH.borrowedName);
    await search(SEARCH.everyProduct);
    await search(SEARCH.broken);
    const v = await fixedView("shop", ID, `${ID} variants`);
    assert.deepEqual(v.alerts.slice(had).map((a) => a.title), [SEARCH_ALERTS.notProducts, SEARCH_ALERTS.notMatching, SEARCH_ALERTS.dbError]);
    assert.ok(untimed(v.lines).includes(fixedSearchLine(SEARCH.borrowedName, UNION_ROWS)));
    assert.ok(untimed(v.lines).includes(fixedSearchLine(SEARCH.broken, "error")));
  });
}

// --- 2. secrets-in-logs (portal) ---
{
  const ID = "secrets-in-logs";
  const LESSON = "A09/sensitive-data/secrets-in-logs.md";
  const bot = async (mode: Mode, index: number): Promise<{ ok: boolean; log: string[] }> => {
    const r = await presenterApi("/api/victim/run", { variant: ID, mode, step: 2, index });
    assert.equal(r.status, 200, r.text);
    return JSON.parse(r.text) as { ok: boolean; log: string[] };
  };
  /** Erik's reset run (every step of it checked); the link he landed on. */
  const resetLink = async (mode: Mode): Promise<string> => {
    const run = await bot(mode, 2);
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.log.length, 4, JSON.stringify(run.log));
    const m = /^clicked the link → (http:\/\/127\.0\.0\.1:8082\/v\/secrets-in-logs\/\w+\/reset\/choose\?token=[0-9a-f]{64})$/.exec(run.log[3]!);
    assert.ok(m, run.log[3]);
    return m[1]!;
  };
  const viewer = async (mode: Mode): Promise<string[]> => untimed((await opsLog("portal", ID, mode)).lines);

  test("2 secrets-in-logs: positive controls, the password on Vulnerable and the token on Naive, from the same payloads", { timeout: 120_000 }, async () => {
    const run = await bot("vulnerable", 0);
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.ok((await viewer("vulnerable")).includes(SECRETS.signInLine.vulnerable));
    const link = await resetLink("naive");
    const last = (await viewer("naive")).at(-1)!;
    const m = SECRETS.linkLine.naive.exec(last);
    assert.ok(m, last);
    assert.equal(m[1], new URL(link).searchParams.get("token"), "the logged token is the one Erik's mail carried");
  });

  test("2 secrets-in-logs: Fixed, after Erik's sign-in, his reset link and the attacker's own sign-in, holds no password and no token; Erik's link works", { timeout: 120_000 }, async () => {
    assert.equal((await bot("fixed", 0)).ok, true);
    const link = await resetLink("fixed");
    const out = await attacker((await demoFence(LESSON, "attacker-terminal", "portal-login.py")).replace("secrets-in-logs/vulnerable", "secrets-in-logs/fixed"));
    assert.match(out, /^erik\.lund: 303 -> \/v\/secrets-in-logs\/fixed\/invoices/);
    const v = await fixedView("portal", ID, `${ID} after the bot and portal-login.py`);
    const lines = untimed(v.lines);
    assert.deepEqual(lines.slice(0, 6), [
      "INFO portal: http: GET /login 200 customer=-",
      SECRETS.signInLine.fixed,
      "INFO portal: http: GET /invoices 200 customer=erik.lund",
      "INFO portal: http: GET /reset 200 customer=-",
      "INFO portal: http: POST /reset 200 customer=erik.lund",
      SECRETS.linkLine.fixed,
    ]);
    assert.equal(lines.at(-1), SECRETS.signInLine.fixed, "the attacker's sign-in is logged without its password too");
    assert.deepEqual(v.alerts, []);
    for (const l of lines) for (const never of SECRETS.fixedNever) assert.doesNotMatch(l, never, l);
    // Erik's own link still works, and choosing a password through it leaves nothing in the log either.
    assert.match((await getPage(link)).text, /<h1>Choose a new password<\/h1>/);
    const chosen = await postForm(new URL("choose", link).href, { token: new URL(link).searchParams.get("token")!, secret: "chosen-in-matrix-4" }); // secret-scan:allow
    assert.equal(chosen.status, 200);
    assert.match(chosen.text, /Your password has been changed\./);
    const after = await fixedView("portal", ID, `${ID} after choosing`);
    for (const l of after.lines) for (const never of [...SECRETS.fixedNever, /chosen-in-matrix-4/]) assert.doesNotMatch(l, never, l);
  });
}

// --- 4. brute-force-no-alert (intranet), before lesson 3 and 5 only because its two runs need a reset between them ---
{
  const ID = "brute-force-no-alert";
  const LESSON = "A09/alerting/brute-force-no-alert.md";
  test("4 brute-force-no-alert: A07's hydra run aimed at Fixed raises the account and all-accounts alerts; the spray, from a clean log, the second", { timeout: 240_000 }, async () => {
    const fences = (await demoFences(LESSON)).filter((t) => t.startsWith("hydra"));
    assert.deepEqual(fences, [BF.hydra("vulnerable"), BF.hydra("naive"), BF.spray("naive"), BF.hydra("fixed"), BF.spray("fixed")]);
    // Positive control for the flaw: Vulnerable's viewer stays silent for the same run.
    assert.match(await attacker(BF.hydra("vulnerable"), 60_000), BF.found.hydra);
    assert.deepEqual((await opsLog("intranet", ID, "vulnerable")).alerts, []);
    assert.ok((await opsLog("intranet", ID, "vulnerable")).lines.length >= BF.minHydraFailures);

    assert.match(await attacker(BF.hydra("fixed"), 60_000), BF.found.hydra);
    const view = await fixedView("intranet", ID, `${ID} hydra`);
    const seen = untimed(view.lines);
    const failed = seen.filter((l) => l === BF.failed("linnea.forsberg")).length;
    assert.ok(failed >= BF.minHydraFailures, `${failed} failures`);
    assert.ok(seen.includes(BF.signedIn("linnea.forsberg")));
    assert.deepEqual(view.alerts.map(({ title, detail }) => ({ title, detail })), [BF.alerts.account("linnea.forsberg"), BF.alerts.all]);

    await resetA09Intranet();
    assert.deepEqual((await opsLog("intranet", ID, "fixed")).lines, [], "the reset emptied Fixed's log before the spray");
    assert.match(await attacker(BF.spray("fixed"), 60_000), BF.found.spray);
    const spray = await fixedView("intranet", ID, `${ID} spray`);
    const lines = untimed(spray.lines);
    assert.equal(lines.filter((l) => l.startsWith("WARN intranet: sso: sign-in failed for ")).length, BF.sprayFailures);
    assert.ok(lines.includes(BF.signedIn("mattias.holmgren")));
    assert.deepEqual(spray.alerts.map(({ title, detail }) => ({ title, detail })), [BF.alerts.all]);
  });
}

// --- 3. log-injection (intranet) ---
{
  const ID = "log-injection";
  test("3 log-injection: the forged sign-in is a line of its own on Vulnerable (\\n) and Naive (\\r), and on Fixed no line is or holds one", async () => {
    // Positive controls: the lesson's fences, one forged line each, as those modes write them.
    await attacker(INJ.fence("vulnerable"));
    assert.equal((await opsLog("intranet", ID, "vulnerable")).lines.filter((l) => INJ.forgedLine.test(l)).length, 1, "Vulnerable: the forged line");
    await attacker(INJ.fence("naive", "r"));
    assert.equal((await opsLog("intranet", ID, "naive")).lines.filter((l) => INJ.forgedLine.test(l)).length, 1, "Naive's bypass: the forged line");

    for (const br of ["n", "r"] as const) assert.equal((await attacker(INJ.fence("fixed", br))).trim(), "200");
    // Henrik really signs in: a genuine record, so "no forged record" doesn't mean "nothing is logged".
    const real = await attacker(`curl -s -o /dev/null -w '%{http_code}' -d staff=${INJ.henrik.staff} -d secret=${INJ.henrik.secret} http://10.68.0.13:8080/v/${ID}/fixed/sso/login`);
    assert.equal(real.trim(), "303");
    const v = await fixedView("intranet", ID, `${ID} fixed`);
    assert.equal(v.lines.length, 3, v.lines.join("\n"));
    const records = v.lines.map((l) => JSON.parse(l) as { event: string; ip: string; staff: string });
    assert.deepEqual(records.map((r) => r.event), ["sso.failed", "sso.failed", "sso.signed_in"]);
    assert.equal(records[2]!.staff, INJ.henrik.staff);
    assert.equal(records[2]!.ip, ATTACKER_IP);
    for (const l of v.lines) {
      assert.ok(l.startsWith('{"time":"'), l);
      assert.doesNotMatch(l, INJ.forgedLine);
      assert.doesNotMatch(l, /[\r\n\u2028\u2029\u0085]/, "no line break survives in a record");
    }
    for (const r of records.slice(0, 2)) assert.ok(r.staff.includes(INJ.forged), "the text is data inside staff, not a record of its own");
    assert.deepEqual(v.alerts, []);
  });
}

// --- 5. logs-deleted-after-rce (intranet) ---
{
  const ID = "logs-deleted-after-rce";
  const check = async (host: string): Promise<void> => {
    const page = await getPage(`${a09Base(ID, "fixed")}it/network?host=${encodeURIComponent(host)}`);
    assert.equal(page.status, 200, host);
  };
  const exists = async (file: string): Promise<boolean> => (await compose("exec", "-T", "intranet", "sh", "-c", `test -f ${file} && echo yes || echo no`)).stdout.trim() === "yes";
  test("5 logs-deleted-after-rce: the payloads aimed at Fixed are all in the store, the deleted local file is an alert, and no backup stands in", async () => {
    const payloads = [RCE.id, RCE.ls, RCE.rmLog("fixed"), RCE.rmBoth("fixed")];
    for (const [i, host] of payloads.entries()) {
      await check(host);
      const v = await fixedView("intranet", ID, `${ID} payload ${i}`);
      assert.equal(v.lines.length, i + 1, v.lines.join("\n"));
      assert.match(v.lines[i]!, RCE.line(host), "the check's own line, written before it ran");
      assert.equal(v.notice, undefined, "Fixed never falls back to a backup copy");
      // The `rm -f` of the log (the third payload) is the first moment the file is gone: the alert is there at once.
      assert.equal(v.alerts.some((a) => a.title === RCE.lost(0, 0).title), i >= 2, `payload ${i}: ${JSON.stringify(v.alerts)}`);
    }
    assert.equal(await exists(RCE.log("fixed")), false, "the injection still deleted the local file");
    assert.equal(await exists(RCE.backup("fixed")), false);
    const v = await fixedView("intranet", ID, `${ID} final`);
    const lost = v.alerts.filter((a) => a.title === RCE.lost(0, 0).title);
    assert.ok(lost.length >= 1, JSON.stringify(v.alerts));
    for (const a of lost) assert.match(a.detail, /^intranet: \d+ lines on the server, \d+ shipped$/);
    // The store counts from 1 again after a recreated file (the lesson's own test), so the shipped count is the store's last.
    assert.match(lost.at(-1)!.detail, /^intranet: 0 lines on the server, \d+ shipped$/, "nothing local");
  });
}

// --- the sweep ---
const FIXED_VIEWS: [Target, string][] = [
  ["shop", "attack-leaves-no-trace"],
  ["portal", "secrets-in-logs"],
  ["intranet", "log-injection"],
  ["intranet", "brute-force-no-alert"],
  ["intranet", "logs-deleted-after-rce"],
];

test("sweep: no Fixed line holds the password, a token or a forged record, and every Fixed alert has a detail", async () => {
  for (const [target, id] of FIXED_VIEWS) await fixedView(target, id, `${id} at the end`);
  assert.ok(observed.length >= 14, `${observed.length} views observed`);
  for (const { what, lines, alerts } of observed) {
    for (const l of lines) {
      assert.doesNotMatch(l, /lingonberry-2021/, what);
      assert.doesNotMatch(l, /token=/, what);
      assert.doesNotMatch(l, INJ.forgedLine, `${what}: a forged record`);
      // A line is a JSON record, or a time stamp, a known level and source: nothing a payload chose starts one.
      assert.ok(l.startsWith('{"time":"') || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ (INFO|WARN|ERROR) (shop|portal|intranet): /.test(l), `${what}: ${l}`);
    }
    for (const a of alerts) {
      assert.notEqual(a.title.trim(), "", `${what}: an alert without a title`);
      assert.notEqual(a.detail.trim(), "", `${what}: ${a.title} has no detail`);
    }
  }
  assert.ok(observed.filter((o) => o.alerts.length > 0).length >= 5, "the sweep saw Fixed's alerts from several lessons");
});
