import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { closeTraceCursors, demoFences, inAttacker, portalBase, postForm, resetA07Portal, traceCursor } from "./helpers.ts";

// user-enum-timing: every answer reads "Invalid username or password.", but the clock tells. A wrong
// password for a real customer waits 200 ms (and runs bcrypt); an unknown name answers at once.
// Vulnerable: one request per name tells them apart. Naive: unknown names wait a random 0 to 200 ms,
// so one request is a coin toss, but a trimmed mean of ten still separates them. Fixed: the same
// bcrypt work and the same 200 ms on every failure.
//
// The statistics are made robust for a busy machine: the names are sampled in turn (round-robin, so
// a load spike hits all of them alike), after one warm-up request each; the gaps the tests look for
// are about 200 ms against margins of 40 to 150 ms; and the means are trimmed (of the SAMPLES taken,
// the fastest and the slowest are set aside, so a mean is of ten), so one stalled request cannot move
// a mean by tens of milliseconds.

const ID = "user-enum-timing";
const LESSON = "A07/user-enumeration/response-timing.md";
const INVALID = "Invalid username or password.";
/** Timed requests per name, after one warm-up each; a trimmed mean is of the middle ten. */
const SAMPLES = 12;
const CUSTOMERS = ["admin", "anna.berg", "erik.lund", "lars.holm", "sofia.nyman"];

const at = (mode: string) => `${portalBase(ID, mode)}/login`;

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
/** The mean without the fastest and the slowest sample. */
const trimmedMean = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b).slice(1, -1);
  return s.reduce((a, b) => a + b, 0) / s.length;
};
const round = (xs: number[]) => xs.map((x) => Math.round(x));

/** One wrong-password sign-in, timed from the host (through the gateway); its answer is checked too. */
async function timed(mode: string, customer: string): Promise<number> {
  const t0 = performance.now();
  const r = await postForm(at(mode), { customer, secret: "wrong-guess" });
  const ms = performance.now() - t0;
  assert.equal(r.status, 200, `${mode} ${customer}`);
  assert.ok(r.text.includes(INVALID), r.text);
  assert.deepEqual(r.setCookies, []);
  return ms;
}

/** `n` timed sign-ins per name after one warm-up each, the names taken in turn. */
async function sample(mode: string, names: string[], n = SAMPLES): Promise<Record<string, number[]>> {
  for (const name of names) await timed(mode, name);
  const out: Record<string, number[]> = Object.fromEntries(names.map((name) => [name, []]));
  for (let i = 0; i < n; i++) for (const name of names) out[name]!.push(await timed(mode, name));
  return out;
}

/** The 25 names in the attacker's list that are not customers. */
async function strangers(): Promise<string[]> {
  const list = (await readFile(new URL("../../attacker/wordlists/a07-customers.txt", import.meta.url), "utf8")).split("\n").filter(Boolean);
  const out = list.filter((u) => !CUSTOMERS.includes(u));
  assert.equal(out.length, 25);
  return out;
}

const loop = (mode: string) =>
  `for u in erik.lund nils.ek; do curl -s -o /dev/null -w "$u %{time_total}\\n" -X POST http://portal:3000/v/${ID}/${mode}/login -d customer=$u -d secret=wrong-guess; done`;
const average = (mode: string) =>
  `for u in erik.lund nils.ek sofia.nyman olle.berg; do for i in $(seq 10); do curl -s -o /dev/null -w '%{time_total}\\n' -X POST http://portal:3000/v/${ID}/${mode}/login -d customer=$u -d secret=wrong-guess; done | python3 -c "import sys,statistics as s; m=round(s.mean(float(x) for x in sys.stdin)*1000); print('%-12s %4d ms %s' % ('$u', m, '#' * (m // 10)))"; done`;

beforeEach(resetA07Portal);
afterEach(() => closeTraceCursors());

test("the lesson's fences: the two usernames and the password in the Victim pane, the brief's curl loops", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), ["nils.ek", "wrong-guess", "erik.lund", "wrong-guess"]);
  assert.deepEqual(await demoFences(LESSON), [loop("vulnerable"), loop("naive"), average("naive"), average("fixed")]);
});

test("vulnerable: a customer's wrong password is 150 ms slower than an unknown name", { timeout: 120_000 }, async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const s = await sample("vulnerable", ["erik.lund", "nils.ek"]);
  const erik = s["erik.lund"]!;
  const nils = s["nils.ek"]!;
  console.log(`vulnerable erik.lund ${round(erik).join(" ")} (median ${Math.round(median(erik))})`);
  console.log(`vulnerable nils.ek   ${round(nils).join(" ")} (median ${Math.round(median(nils))})`);
  assert.ok(median(erik) - median(nils) >= 150, `median gap ${median(erik) - median(nils)} ms`);
  assert.ok(nils.filter((x) => x < 120).length >= 10, `nils.ek under 120 ms: ${nils.filter((x) => x < 120).length} of ${SAMPLES}`);
  await trace.next((e) => e["detail"] === "failure delay: 200 ms (known customer)");
  await trace.next((e) => e["detail"] === "failure delay: 0 ms (unknown name)");
  // The right password still signs in.
  const right = await postForm(at("vulnerable"), { customer: "erik.lund", secret: "lingonberry-2021" }); // secret-scan:allow
  assert.equal(right.status, 303);
  assert.equal(right.location, "invoices");
});

test("naive, the plain attack: one request per name calls at least 3 of the 25 strangers customers", { timeout: 120_000 }, async () => {
  const names = await strangers();
  await timed("naive", names[0]!);
  const times: Record<string, number> = {};
  for (const name of names) times[name] = await timed("naive", name);
  const falseCustomers = names.filter((n) => times[n]! > 120);
  console.log(`naive, one request each: ${names.map((n) => `${n} ${Math.round(times[n]!)}`).join(", ")}`);
  console.log(`naive, slower than 120 ms (false customers): ${falseCustomers.length}: ${falseCustomers.join(" ")}`);
  assert.ok(falseCustomers.length >= 3, `false customers: ${falseCustomers.length}`);
});

/**
 * Requests per name in the naive bypass. A stranger's wait is uniform from 0 to 200 ms (a standard deviation of about
 * 58 ms), so a trimmed mean of 14 moves by about 15 ms, while every customer's request waits the full 200 ms.
 */
const BYPASS_SAMPLES = 16;
/** The least gap between the fastest customer's and the slowest stranger's trimmed mean (expected: about 80 ms). */
const BYPASS_GAP_MS = 30;

test("naive, the bypass: trimmed means of 14 put every customer above every stranger, by a clear gap", { timeout: 180_000 }, async () => {
  const customers = ["erik.lund", "anna.berg", "sofia.nyman"];
  const unknown = (await strangers()).slice(0, 3).concat(["nils.ek", "olle.berg", "karin.ost"]);
  const s = await sample("naive", [...customers, ...unknown], BYPASS_SAMPLES);
  const means = Object.fromEntries(Object.entries(s).map(([name, xs]) => [name, trimmedMean(xs)]));
  for (const [name, xs] of Object.entries(s)) console.log(`naive ${name.padEnd(12)} trimmed mean ${Math.round(means[name]!)} ms: ${round(xs).join(" ")}`);
  // Decided by the order, not by a fixed bound: a busy machine slows every name alike (they are sampled in turn), so
  // the gap between the two groups survives where an absolute threshold would not.
  const fastestCustomer = Math.min(...customers.map((n) => means[n]!));
  const slowestStranger = Math.max(...unknown.map((n) => means[n]!));
  console.log(`naive fastest customer ${Math.round(fastestCustomer)} ms, slowest stranger ${Math.round(slowestStranger)} ms`);
  assert.ok(fastestCustomer - slowestStranger >= BYPASS_GAP_MS, `gap ${Math.round(fastestCustomer - slowestStranger)} ms`);
  // Every customer's failure waits the full 200 ms, whatever the load.
  for (const n of customers) assert.ok(means[n]! >= 200, `${n} trimmed mean ${Math.round(means[n]!)} ms`);
});

test("fixed: a customer and an unknown name take the same time", { timeout: 180_000 }, async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  // Two pairs, so the check doesn't rest on one customer and one stranger.
  const pairs = [["erik.lund", "nils.ek"], ["anna.berg", "olle.berg"]] as const;
  const s = await sample("fixed", pairs.flat());
  for (const [customer, stranger] of pairs) {
    const c = s[customer]!;
    const u = s[stranger]!;
    console.log(`fixed ${customer.padEnd(9)} ${round(c).join(" ")} (median ${Math.round(median(c))}, trimmed mean ${Math.round(trimmedMean(c))})`);
    console.log(`fixed ${stranger.padEnd(9)} ${round(u).join(" ")} (median ${Math.round(median(u))}, trimmed mean ${Math.round(trimmedMean(u))})`);
    assert.ok(Math.abs(median(c) - median(u)) < 40, `${customer}/${stranger} median gap ${median(c) - median(u)} ms`);
    assert.ok(Math.abs(trimmedMean(c) - trimmedMean(u)) < 40, `${customer}/${stranger} mean gap ${trimmedMean(c) - trimmedMean(u)} ms`);
    // Both wait the full delay: the slow path is now every path.
    assert.ok(median(u) >= 200, `${stranger} median ${median(u)} ms`);
  }
  await trace.next((e) => e["detail"] === "failure delay: 200 ms (known customer)");
  await trace.next((e) => e["detail"] === "failure delay: 200 ms (unknown name)");
  // The right password still signs in, at once (no delay), and starts a session.
  const right = await postForm(at("fixed"), { customer: "erik.lund", secret: "lingonberry-2021" }); // secret-scan:allow
  assert.equal(right.status, 303);
  assert.equal(right.location, "invoices");
  assert.equal(right.setCookies.length, 1);
  const admin = await postForm(at("fixed"), { customer: "admin", secret: "nordvik-admin-demo-only" }); // secret-scan:allow
  assert.equal(admin.status, 303);
  assert.equal(admin.location, "admin");
});

test("the lesson's averaging fence prints a mean and a bar of one # per 10 ms per name", { timeout: 180_000 }, async () => {
  const f = await demoFences(LESSON);
  for (const fence of [f[2]!, f[3]!]) {
    const r = await inAttacker([fence], 120_000);
    console.log(r.stdout.trim());
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const rows = r.stdout.trimEnd().split("\n").map((l) => /^(\S+) +(\d+) ms (#*)$/.exec(l));
    assert.deepEqual(rows.map((m) => m?.[1]), ["erik.lund", "nils.ek", "sofia.nyman", "olle.berg"], r.stdout);
    for (const m of rows) assert.equal(m![3]!.length, Math.floor(Number(m![2]) / 10), m![0]);
  }
});
