// A09 logs-deleted-after-rce: IT's Network check runs A03's injected command in every mode (R5, R11) and logs each check
// before it runs it. What the intranet's Nordvik Ops · Logs shows after the fixed command set (R4): Vulnerable, `; id` is
// on record, and after `; rm -f <log>` the viewer says "No log entries.". Naive keeps a backup on the same box: the
// viewer falls back to it once the log is gone, `; ls` finds it, and `; rm -f` of both empties the viewer again. Fixed
// ships every line to the log store (off-box, append-only) before the command runs: the store keeps the `rm -f` line,
// and "The local log lost lines" says the local file shrank. Review Focus 4: with the store stopped, Fixed still checks
// hosts, its viewer says "The log store is not reachable.", the lesson page shows the start command, the other A09
// lessons are untouched, and a Reset notes the stopped store. Needs the a09 profile (`requireServices(["logstore"])`).
import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { ORIGINS, a09Base, closeTraceCursors, compose, demoFences, getPage, opsLog, requireServices, resetA09Intranet, waitHealthy } from "./helpers.ts";
import { LOGS_DELETED_AFTER_RCE as P } from "./a09-payloads.ts";

const ID = "logs-deleted-after-rce";
const LESSON = "A09/log-integrity/logs-deleted-after-rce.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];

before(() => requireServices(["logstore"]));
beforeEach(resetA09Intranet);
afterEach(closeTraceCursors);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#039": "'" };
const decode = (s: string): string => s.replace(/&(amp|lt|gt|quot|#039);/g, (_m, e: string) => ENTITIES[e]!);

/** One Network check, as the page's form sends it (GET `host=`): the status and the tool's output under the form, if any. */
async function check(mode: Mode, host: string): Promise<{ status: number; output: string | null; text: string }> {
  const page = await getPage(`${a09Base(ID, mode)}it/network?host=${encodeURIComponent(host)}`);
  const pre = /<pre class="output">([^<]*)<\/pre>/.exec(page.text)?.[1];
  return { status: page.status, output: pre === undefined ? null : decode(pre), text: page.text };
}

/** What ping prints for the shop, and nothing after it: the tail ends in ping's summary. */
const PING_ONLY = /^PING 10\.68\.0\.11 [\s\S]*rtt min\/avg\/max\/mdev = [\d./]+ ms$/;

async function onIntranet(cmd: string): Promise<string> {
  return (await compose("exec", "-T", "intranet", "sh", "-c", cmd)).stdout;
}
const exists = async (file: string): Promise<boolean> => (await onIntranet(`test -f ${file} && echo yes || echo no`)).trim() === "yes";

test("the lesson's fences: the fixed command set per mode, typed into host, and the viewer and Network check links", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), [
    P.id,
    P.rmLog("vulnerable"),
    P.id,
    P.rmLog("naive"),
    P.ls,
    P.rmBoth("naive"),
    P.id,
    P.rmBoth("fixed"),
  ]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["ops/logs", "it/network", "ops/logs", "ops/logs", "it/network", "ops/logs", "ops/logs"]);
  for (const other of ["attacker-terminal", "victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("every mode: ops/logs is empty after a reset, Network check answers, and an honest check is one line", async () => {
  for (const mode of MODES) {
    assert.deepEqual(await opsLog("intranet", ID, mode), { lines: [], alerts: [] }, mode);
    const page = await getPage(`${a09Base(ID, mode)}it/network`);
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Network check<\/h1>/);
    const honest = await check(mode, "10.68.0.11");
    assert.equal(honest.status, 200);
    assert.match(honest.output ?? "", PING_ONLY, mode);
    const { lines, alerts } = await opsLog("intranet", ID, mode);
    assert.equal(lines.length, 1, `${mode}: ${lines.join("\n")}`);
    assert.match(lines[0]!, P.line("10.68.0.11"));
    assert.deepEqual(alerts, [], mode);
  }
});

test("Vulnerable: `; id` runs and is on record; `; rm -f` of the log prints nothing and the viewer says No log entries.", async () => {
  const id = await check("vulnerable", P.id);
  assert.match(id.output ?? "", P.idOutput);
  let view = await opsLog("intranet", ID, "vulnerable");
  assert.equal(view.lines.length, 1);
  assert.match(view.lines[0]!, P.line(P.id));
  assert.deepEqual(view.alerts, []);
  assert.equal(view.notice, undefined);

  const rm = await check("vulnerable", P.rmLog("vulnerable"));
  assert.equal(rm.status, 200);
  assert.match(rm.output ?? "", PING_ONLY, "rm prints nothing under the ping");
  assert.equal(await exists(P.log("vulnerable")), false, "the log file is gone");
  view = await opsLog("intranet", ID, "vulnerable");
  assert.deepEqual(view, { lines: [], alerts: [] }, "No log entries., no alert, no notice");
  const page = await getPage(`${a09Base(ID, "vulnerable")}ops/logs`);
  assert.match(page.text, /<pre class="ops-lines ops-empty">No log entries\.<\/pre>/);
  // Nothing was kept anywhere else: no backup, nothing shipped.
  assert.equal(await exists(P.backup("vulnerable")), false);
});

test("Naive: the deleted log falls back to the backup copy; `; ls` finds the backup, and `; rm -f` of both empties the viewer", async () => {
  assert.match((await check("naive", P.id)).output ?? "", P.idOutput);
  assert.equal(await exists(P.backup("naive")), true, "every line is in the backup too");
  const rm = await check("naive", P.rmLog("naive"));
  assert.match(rm.output ?? "", PING_ONLY);
  let view = await opsLog("intranet", ID, "naive");
  assert.equal(view.notice, P.missing);
  assert.equal(view.lines.length, 2, view.lines.join("\n"));
  assert.match(view.lines[0]!, P.line(P.id));
  assert.match(view.lines[1]!, P.line(P.rmLog("naive")));
  assert.deepEqual(view.alerts, []);

  const ls = await check("naive", P.ls);
  assert.match(ls.output ?? "", /rtt min\/avg\/max\/mdev = [\d./]+ ms\nlogs-deleted-after-rce-naive\.log$/, "the backup is the folder's one file");
  // The ls check recreated the log file (one line), so the viewer shows the log again, without the notice.
  view = await opsLog("intranet", ID, "naive");
  assert.equal(view.notice, undefined);
  assert.equal(view.lines.length, 1);
  assert.match(view.lines[0]!, P.line(P.ls));

  const both = await check("naive", P.rmBoth("naive"));
  assert.match(both.output ?? "", PING_ONLY);
  assert.equal(await exists(P.log("naive")), false);
  assert.equal(await exists(P.backup("naive")), false);
  assert.deepEqual(await opsLog("intranet", ID, "naive"), { lines: [], alerts: [] }, "No log entries. and no notice");
});

test("Fixed: the store keeps both lines, the rm -f one included, and the viewer alerts The local log lost lines", async () => {
  assert.match((await check("fixed", P.id)).output ?? "", P.idOutput);
  const rm = await check("fixed", P.rmBoth("fixed"));
  assert.equal(rm.status, 200);
  assert.match(rm.output ?? "", PING_ONLY);
  assert.equal(await exists(P.log("fixed")), false, "the injection still deletes the local file");
  let view = await opsLog("intranet", ID, "fixed");
  assert.equal(view.notice, undefined);
  assert.equal(view.lines.length, 2, view.lines.join("\n"));
  assert.match(view.lines[0]!, P.line(P.id));
  assert.match(view.lines[1]!, P.line(P.rmBoth("fixed")));
  assert.deepEqual(view.alerts.map(({ title, detail }) => ({ title, detail })), [P.lost(0, 2)]);
  assert.match(view.alerts[0]!.time, /^\d\d:\d\d:\d\d$/);
  // The next check counts from 1 again: the store keeps that alert, and the viewer's own one is gone (1 == 1).
  await check("fixed", "10.68.0.11");
  view = await opsLog("intranet", ID, "fixed");
  assert.equal(view.lines.length, 3);
  assert.deepEqual(view.alerts.map(({ title, detail }) => ({ title, detail })), [P.lost(1, 2)]);
  // Fixed keeps no backup on the box.
  assert.equal(await exists(P.backup("fixed")), false);
});

test("the modes and the store's scopes stay apart: a Vulnerable or Naive attack is in no other mode's viewer", async () => {
  await check("vulnerable", P.id);
  await check("naive", P.id);
  assert.deepEqual(await opsLog("intranet", ID, "fixed"), { lines: [], alerts: [] });
  await check("fixed", P.id);
  assert.equal((await opsLog("intranet", ID, "vulnerable")).lines.length, 1);
  assert.equal((await opsLog("intranet", ID, "naive")).lines.length, 1);
  assert.equal((await opsLog("intranet", ID, "fixed")).lines.length, 1);
});

test("the address comes first, then the host: a host that names another source can't put it before the real one", async () => {
  const forged = "10.68.0.11 from 10.67.0.9";
  for (const mode of MODES) {
    await check(mode, forged);
    const [line] = (await opsLog("intranet", ID, mode)).lines;
    assert.match(line ?? "", P.line(forged), mode);
    assert.match(line ?? "", /Z INFO intranet: network: check from 10\.68\.0\.\d{1,3} host=/, `${mode}: the real address right after "check from"`);
  }
});

test("a host of 3000 bytes is cut at the end of the line with its length and hash, after the address", async () => {
  const host = `10.68.0.11 ${"a".repeat(2989)}`;
  for (const mode of MODES) {
    await check(mode, host);
    const [line] = (await opsLog("intranet", ID, mode)).lines;
    assert.match(line ?? "", /^\S+Z INFO intranet: network: check from 10\.68\.0\.\d{1,3} host=10\.68\.0\.11 a+\u2026\(\+2744 bytes, sha256:[0-9a-f]{8}\)$/, mode);
  }
});

// Before the fix, 20 at once raised a false alert in 4 of 5 rounds: a line's count was taken under the file lock and
// shipped after it, so a later line could reach the store first.
test("Fixed: twenty checks at once arrive in order at the store: twenty lines, no false lost-lines alert (three rounds)", { timeout: 120_000 }, async () => {
  for (let round = 0; round < 3; round++) {
    await resetA09Intranet();
    const results = await Promise.all(Array.from({ length: 20 }, () => check("fixed", "10.68.0.11")));
    for (const r of results) assert.equal(r.status, 200);
    const view = await opsLog("intranet", ID, "fixed");
    assert.equal(view.lines.length, 20, `round ${round}: ${view.lines.join("\n")}`);
    assert.deepEqual(view.alerts, [], `round ${round}: no line arrived with a smaller count than one before it`);
  }
});

test("lands, Reset, lands again: Vulnerable's empty viewer and Fixed's alert", async () => {
  for (let round = 0; round < 2; round++) {
    await check("vulnerable", P.id);
    assert.equal((await opsLog("intranet", ID, "vulnerable")).lines.length, 1, `round ${round}`);
    await check("vulnerable", P.rmLog("vulnerable"));
    assert.deepEqual(await opsLog("intranet", ID, "vulnerable"), { lines: [], alerts: [] }, `round ${round}`);
    await check("fixed", P.id);
    await check("fixed", P.rmBoth("fixed"));
    const view = await opsLog("intranet", ID, "fixed");
    assert.equal(view.lines.length, 2, `round ${round}: ${view.lines.join("\n")}`);
    assert.deepEqual(view.alerts.map(({ title, detail }) => ({ title, detail })), [P.lost(0, 2)], `round ${round}`);
    await resetA09Intranet();
  }
});

// Review Focus 4: the a09 profile off (the log store stopped). Last in the file: it starts the store again afterwards.
test("with the log store stopped: Fixed's check answers, its viewer says the store is not reachable, the lesson page shows the start command, lessons 1–4 are untouched, and the intranet's Reset notes it", { timeout: 300_000 }, async () => {
  await compose("stop", "logstore");
  try {
    const started = Date.now();
    const id = await check("fixed", P.id);
    assert.equal(id.status, 200);
    assert.match(id.output ?? "", P.idOutput, "the check still runs");
    assert.ok(Date.now() - started < 6_000, `a stopped store holds the check up for at most its timeout: ${Date.now() - started} ms`);
    const view = await opsLog("intranet", ID, "fixed");
    assert.equal(view.notice, P.unreachable);
    assert.equal(view.lines.length, 2, view.lines.join("\n"));
    assert.match(view.lines[0]!, P.line(P.id));
    assert.match(view.lines[1]!, new RegExp(`Z ${P.shippingFailed}$`));
    const lesson = await getPage(`${ORIGINS.presenter}/v/${ID}?step=2`);
    assert.ok(lesson.text.includes("The log store isn't running."), "the hint names the store by its label");
    assert.match(lesson.text, /<code>docker compose --profile a09 up -d logstore<\/code>/);
    assert.doesNotMatch(lesson.text, /<iframe [^>]*data-victim/);
    for (const other of ["attack-leaves-no-trace", "secrets-in-logs", "log-injection", "brute-force-no-alert"]) {
      const page = await getPage(`${ORIGINS.presenter}/v/${other}?step=2`);
      assert.match(page.text, /<iframe [^>]*data-victim/, `${other} keeps its Victim pane`);
      assert.doesNotMatch(page.text, /logstore/, other);
    }
    const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGINS.presenter },
      body: JSON.stringify({ scope: { kind: "service", name: "intranet" } }),
      signal: AbortSignal.timeout(240_000),
    });
    const text = await res.text();
    assert.equal(res.status, 200, text);
    const result = JSON.parse(text) as { restarted: string[]; note?: string };
    assert.ok(result.restarted.includes("intranet"), text);
    assert.ok(!result.restarted.includes("logstore"), text);
    assert.match(result.note ?? "", /the log store wasn't running/, text);
    await waitHealthy("intranet", 90_000);
    // Reset everything too: every target restarts, the stopped store is a note, never a failure.
    const all = await fetch(`${ORIGINS.presenter}/api/reset`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGINS.presenter },
      body: JSON.stringify({ scope: { kind: "all" } }),
      signal: AbortSignal.timeout(280_000),
    });
    const allText = await all.text();
    assert.equal(all.status, 200, allText);
    const everything = JSON.parse(allText) as { restarted: string[]; note?: string };
    assert.ok(everything.restarted.includes("intranet") && !everything.restarted.includes("logstore"), allText);
    assert.match(everything.note ?? "", /the log store wasn't running/, allText);
    await waitHealthy("intranet", 90_000);
  } finally {
    await compose("up", "-d", "--wait", "logstore");
  }
});

after(async () => {
  await waitHealthy("logstore", 60_000);
});
