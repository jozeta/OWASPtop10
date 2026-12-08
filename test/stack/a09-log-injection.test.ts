// A09 log-injection: the intranet's staff sign-in writes its own log line in each mode (R9), and one failed sign-in from
// the attacker's box carries a line break in the staff ID. What the intranet's Nordvik Ops · Logs shows (R4, read as the
// browser does: a lone CR is a line break there). Vulnerable: a line of its own, `<time> INFO sso: signed in: henrik.dahl
// from 10.20.4.17`, a sign-in that never happened. Naive strips `\n`: that attempt is glued onto the failure line, and
// `\r` makes the forged line stand on its own again. Fixed writes one JSON object per event, trusted fields first, the
// staff ID escaped by json_encode and capped: no record starts with the forged text. A real sign-in by Henrik is a
// genuine `signed in` record in every mode.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { a09Base, closeTraceCursors, compose, demoFences, getPage, inAttacker, opsLog, postForm, resetA09Intranet } from "./helpers.ts";
import { ATTACKER_IP, LOG_INJECTION as P } from "./a09-payloads.ts";

const ID = "log-injection";
const LESSON = "A09/log-injection/forged-sign-in.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

beforeEach(resetA09Intranet);
afterEach(closeTraceCursors);

/** Runs a fence in the attacker box and returns its output. */
async function attack(line: string): Promise<string> {
  const r = await inAttacker([line], 10_000);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim();
}

/** A sign-in from the attacker's box (so `ip` is 10.68.0.20); the HTTP status. */
async function signIn(mode: Mode, staff: string, secret: string): Promise<string> {
  return attack(`curl -s -o /dev/null -w '%{http_code}' --data-urlencode ${shellQuote(`staff=${staff}`)} --data-urlencode ${shellQuote(`secret=${secret}`)} http://10.68.0.13:8080/v/${ID}/${mode}/sso/login`);
}

/** A bash `$'…'` word for any text (the shell's own escapes). */
function shellQuote(s: string): string {
  return `$'${[...s].map((c) => (/[A-Za-z0-9 .,:=@_/+-]/.test(c) ? c : `\\U${c.codePointAt(0)!.toString(16).padStart(8, "0")}`)).join("")}'`;
}

/** The scope's raw log file as the intranet wrote it. */
async function rawLog(mode: Mode): Promise<string> {
  const r = await compose("exec", "-T", "intranet", "sh", "-c", `cat /tmp/ops/log/${ID}-${mode}.log 2>/dev/null`);
  return r.stdout;
}

type OpsRecord = { time: string; level: string; event: string; ip: string; staff: string; staff_cut?: string };
/** Fixed's lines, each parsed as one JSON object. */
async function fixedRecords(): Promise<OpsRecord[]> {
  return (await opsLog("intranet", ID, "fixed")).lines.map((l) => JSON.parse(l) as OpsRecord);
}

test("the lesson's fences: the forgery per mode (Naive also with \\r, Fixed with both), each followed by ops/logs", async () => {
  assert.deepEqual(await demoFences(LESSON), [P.fence("vulnerable"), P.fence("naive"), P.fence("naive", "r"), P.fence("fixed"), P.fence("fixed", "r")]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["ops/logs", "ops/logs", "ops/logs", "ops/logs"]);
  for (const other of ["victim", "victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("every mode: ops/logs is the intranet's Nordvik Ops · Logs without a sign-in, empty after a reset; the sign-in page answers", async () => {
  for (const mode of MODES) {
    assert.deepEqual(await opsLog("intranet", ID, mode), { lines: [], alerts: [] }, mode);
    const page = await getPage(`${a09Base(ID, mode)}ops/logs`);
    assert.match(page.text, /Nordvik Ops · Logs/);
    assert.match(page.text, /<span class="ops-source">intranet<\/span>/);
    const login = await getPage(`${a09Base(ID, mode)}sso/login`);
    assert.equal(login.status, 200, mode);
    assert.match(login.text, /<h1>Nordvik sign-in<\/h1>/, mode);
    const root = await getPage(a09Base(ID, mode));
    assert.equal(root.status, 303, `${mode}: the intranet is behind the sign-in`);
    assert.match(root.location, /sso\/login$/);
  }
});

test("Vulnerable: one failed sign-in prints 200 and the viewer shows the forged sign-in as a line of its own", async () => {
  assert.equal(await attack(P.fence("vulnerable")), "200");
  const { lines, alerts } = await opsLog("intranet", ID, "vulnerable");
  assert.deepEqual(alerts, []);
  assert.equal(lines.length, 3, lines.join("\n"));
  assert.match(lines[0]!, /^\S+Z WARN sso: sign-in failed for henrik\.dahl from 10\.20\.4\.17$/);
  assert.match(lines[1]!, P.forgedLine);
  assert.match(lines[2]!, new RegExp(`^\\S+Z WARN sso: sign-in failed for nobody from ${ATTACKER_IP.replaceAll(".", "\\.")}$`));
  assert.equal(lines.filter((l) => P.forgedLine.test(l)).length, 1);
  // The payoff (the highlight) is the first match on the page and among the newest lines (T3-A1).
  assert.equal(lines.join("\n").indexOf(P.forged), lines[0]!.length + 1 + lines[1]!.indexOf(P.forged));
});

test("Naive: the \\n attempt is glued onto the failure line; the \\r one stands on its own again", async () => {
  assert.equal(await attack(P.fence("naive")), "200");
  const glued = await opsLog("intranet", ID, "naive");
  assert.equal(glued.lines.length, 1, glued.lines.join("\n"));
  assert.match(glued.lines[0]!, /^\S+Z WARN sso: sign-in failed for henrik\.dahl from 10\.20\.4\.17\d{4}-\d\d-\d\dT\S+Z INFO sso: signed in: henrik\.dahl from 10\.20\.4\.17\d{4}-\S+Z WARN sso: sign-in failed for nobody from 10\.68\.0\.20$/);
  assert.ok(!glued.lines.some((l) => P.forgedLine.test(l)), "no record starts with the forged text");

  assert.equal(await attack(P.fence("naive", "r")), "200");
  const { lines, alerts } = await opsLog("intranet", ID, "naive");
  assert.deepEqual(alerts, []);
  assert.equal(lines.length, 4, lines.join("\n"));
  assert.equal(lines[0], glued.lines[0]);
  assert.match(lines[2]!, P.forgedLine);
  assert.match(lines[3]!, /^\S+Z WARN sso: sign-in failed for nobody from 10\.68\.0\.20$/);
  // In the file it is one line holding two CRs: only the viewer (HTML) breaks it.
  const raw = (await rawLog("naive")).split("\n").filter((l) => l !== "");
  assert.equal(raw.length, 2);
  assert.equal(raw[1]!.split("\r").length, 3);
});

test("Fixed: both attempts are one JSON record each, trusted fields first, the line breaks escaped inside staff", async () => {
  assert.equal(await attack(P.fence("fixed")), "200");
  assert.equal(await attack(P.fence("fixed", "r")), "200");
  const view = await opsLog("intranet", ID, "fixed");
  assert.deepEqual(view.alerts, []);
  assert.equal(view.lines.length, 2, view.lines.join("\n"));
  for (const l of view.lines) {
    assert.match(l, /^\{"time":"[^"]+","level":"WARN","event":"sso\.failed","ip":"10\.68\.0\.20","staff":"henrik\.dahl from 10\.20\.4\.17\\[nr]/, l);
    assert.ok(!P.forgedLine.test(l));
  }
  const records = await fixedRecords();
  for (const [i, br] of [[0, "\n"], [1, "\r"]] as const) {
    const r = records[i]!;
    assert.deepEqual(Object.keys(r), ["time", "level", "event", "ip", "staff"]);
    assert.match(r.time, STAMP);
    assert.equal(r.ip, ATTACKER_IP);
    const parts = r.staff.split(br);
    assert.equal(parts.length, 3, JSON.stringify(r.staff));
    assert.equal(parts[0], "henrik.dahl from 10.20.4.17");
    assert.match(parts[1]!, /^\S+Z INFO sso: signed in: henrik\.dahl from 10\.20\.4\.17$/);
    assert.match(parts[2]!, /^\S+Z WARN sso: sign-in failed for nobody$/);
  }
});

test("Fixed: U+2028, U+2029, U+0085, a quote, a backslash and markup stay inside the record; a 3 000-character staff ID is capped with a marker", async () => {
  assert.equal(await signIn("fixed", "a\u2028b\u2029c\\nd\"e\u0085f<img src=x onerror=alert(1)>", "x"), "200");
  const long = "y".repeat(3000);
  assert.equal(await signIn("fixed", long, "x"), "200");
  const file = await rawLog("fixed");
  assert.ok(file.includes(String.raw`"staff":"a\u2028b\u2029c\\nd\"e\u0085f<img src=x onerror=alert(1)>"`), file);
  const lines = file.split("\n").filter((l) => l !== "");
  assert.equal(lines.length, 2);
  for (const l of lines) assert.ok(Buffer.byteLength(l) <= 2048, `${Buffer.byteLength(l)} bytes`);
  const [odd, capped] = (await fixedRecords());
  assert.equal(odd!.staff, "a\u2028b\u2029c\\nd\"e\u0085f<img src=x onerror=alert(1)>");
  assert.equal(capped!.staff, "y".repeat(256));
  assert.match(capped!.staff_cut!, /^\+2744 bytes, sha256:[0-9a-f]{8}$/);
  assert.deepEqual(Object.keys(capped!), ["time", "level", "event", "ip", "staff", "staff_cut"]);
  const page = await getPage(`${a09Base(ID, "fixed")}ops/logs`);
  assert.ok(!page.text.includes("<img"), "the viewer escapes the logged markup");
});

test("a real sign-in by Henrik is a genuine signed-in record in every mode", async () => {
  for (const mode of MODES) {
    assert.equal(await signIn(mode, P.henrik.staff, P.henrik.secret), "303", mode);
    const { lines } = await opsLog("intranet", ID, mode);
    assert.equal(lines.length, 1, `${mode}: ${lines.join("\n")}`);
    if (mode === "fixed") {
      const r = JSON.parse(lines[0]!) as OpsRecord;
      assert.deepEqual({ ...r, time: "t" }, { time: "t", level: "INFO", event: "sso.signed_in", ip: ATTACKER_IP, staff: "henrik.dahl" });
    } else {
      assert.match(lines[0]!, /^\S+Z INFO sso: signed in: henrik\.dahl from 10\.68\.0\.20$/, mode);
    }
  }
  // Through the gateway too (the Victim pane's way in): the sign-in lands in the directory.
  const res = await postForm(`${a09Base(ID, "vulnerable")}sso/login`, { staff: P.henrik.staff, secret: P.henrik.secret });
  assert.equal(res.status, 303);
});

test("a mode's records are absent from the other modes' viewers", async () => {
  assert.equal(await attack(P.fence("vulnerable")), "200");
  for (const mode of ["naive", "fixed"] as const) assert.deepEqual(await opsLog("intranet", ID, mode), { lines: [], alerts: [] }, mode);
});

test("lands, Reset, lands again", async () => {
  for (let round = 1; round <= 2; round++) {
    if (round === 2) await resetA09Intranet();
    assert.deepEqual(await opsLog("intranet", ID, "vulnerable"), { lines: [], alerts: [] }, `round ${round}: empty first`);
    assert.equal(await attack(P.fence("vulnerable")), "200");
    const { lines } = await opsLog("intranet", ID, "vulnerable");
    assert.equal(lines.length, 3, `round ${round}`);
    assert.match(lines[1]!, P.forgedLine, `round ${round}`);
  }
});
