import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A01_PORTAL_SEED, ORIGINS, clearCollector, closeTraceCursors, collectorLog, demoFences, getPage, inAttacker, portalBase, postForm, presenterApi, resetA07Portal, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// session-id-in-url: the Nordvik app's in-app browser drops cookies, so the portal carries the session
// in the address (`?sid=…` on every link). Vulnerable takes a sid from any link and keeps it through
// the sign-in, so the attacker's link (the collector's phish/portal-sid, sid a7a7…) makes Erik's
// session one she knows. Naive takes only sids it issued, but phish/portal-sid-issued asks the portal
// for one first. Fixed keeps the session in an HttpOnly cookie, gives a new token at the sign-in, and
// never reads a sid from the URL.

const ID = "session-id-in-url";
const LESSON = "A07/session-management/id-in-url.md";
const SID = "a7".repeat(32);
const ERIK = A01_PORTAL_SEED.customers.find((c) => c.username === "erik.lund")!;
const WELCOME = "Welcome back, erik.lund";
const SESSION = "nordvik_portal_session";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];

const at = (mode: Mode, path: string) => `${portalBase(ID, mode)}/${path}`;
const issuedFence = (mode: Mode) =>
  `sid=$(grep -o 'fixation: sid=[0-9a-f]*' ~/collector.log | tail -1 | cut -d= -f2); curl -s "http://portal:3000/v/${ID}/${mode}/invoices?sid=$sid" | grep -o 'Welcome back, [^<]*'`;

/**
 * The lesson's fences: the chosen sid's replay is a victim-link in every mode (the Victim pane is the attacker's
 * browser), the issued sid's replay an attacker fence for Naive. Fixed's issued link is no fence any more (the
 * portal issues no sid to log); the test still runs its replay.
 */
async function fences(): Promise<{ chosen: string; issued: Record<"naive" | "fixed", string> }> {
  assert.deepEqual(await demoFences(LESSON), [issuedFence("naive")]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), Array(3).fill(`invoices?sid=${SID}`));
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), ["phish/portal-sid"]);
  assert.deepEqual(await demoFences(LESSON, "victim"), [], "Erik signs in in his own browser (the bot)");
  return { chosen: `invoices?sid=${SID}`, issued: { naive: issuedFence("naive"), fixed: issuedFence("fixed") } };
}

/** The lesson's victim-link in the attacker's browser (no cookie): Erik's invoices, or the sign-in redirect. */
const openChosen = (mode: Mode, link: string) => getPage(at(mode, link));

/** The lesson's victim-bot fences, in order: [mode, link]. */
const BOT = [["vulnerable", "phish/portal-sid"], ["naive", "phish/portal-sid"], ["naive", "phish/portal-sid-issued"], ["fixed", "phish/portal-sid"]] as const;

/** Has the victim bot (Erik) follow the lesson's n-th victim-bot fence's link and sign in: the run's result. */
async function erikFollows(index: number): Promise<{ ok: boolean; log: string[] }> {
  const bots = await demoFences(LESSON, "victim-bot");
  assert.deepEqual(bots, BOT.map(([, link]) => `erik-follows-attacker-link ${link}`));
  const r = await presenterApi("/api/victim/run", { variant: ID, mode: BOT[index]![0], step: 2, index });
  assert.equal(r.status, 200, r.text);
  return JSON.parse(r.text) as { ok: boolean; log: string[] };
}

/** A lesson fence from the attacker box: what grep printed (its exit code is 1 when it found nothing). */
async function replay(fence: string): Promise<{ code: number; out: string }> {
  const r = await inAttacker([fence]);
  return { code: r.code, out: r.stdout.trim() };
}

/** The sid the collector's phish/portal-sid-issued page logged last. */
async function loggedSid(): Promise<string> {
  const sid = [...(await collectorLog()).matchAll(/fixation: sid=([0-9a-f]{64})$/gm)].at(-1)?.[1];
  assert.ok(sid && sid !== SID, "the collector logged a sid the portal issued");
  return sid;
}

/** The sid in a Location such as `/v/<id>/<mode>/login?sid=<sid>`, or undefined. */
const sidIn = (location: string) => /[?&]sid=([0-9a-f]{64})$/.exec(location)?.[1];

/** Every `<a href>` and `<form action>` of a page. */
const linksOf = (r: PageResult) => [...r.text.matchAll(/<(?:a\b[^>]*\bhref|form\b[^>]*\baction)="([^"]*)"/g)].map((m) => m[1]!);
const welcomed = (r: PageResult) => r.status === 200 && r.text.includes(`<h1>${WELCOME}</h1>`);

/** Ends whatever session the attacker's sid is (Sign out with it), so no earlier test's adoption lingers. */
async function forgetChosenSid(): Promise<void> {
  for (const mode of MODES) await postForm(at(mode, `logout?sid=${SID}`), {});
}

beforeEach(async () => {
  await resetA07Portal();
  await clearCollector();
  await forgetChosenSid();
});
after(forgetChosenSid);
afterEach(() => closeTraceCursors());

test("vulnerable: a sid from a link becomes Erik's session, and the attacker's browser opens his invoices", { timeout: 90_000 }, async () => {
  const { chosen } = await fences();
  // The attacker's browser opens the link first: the collector sends it to the real sign-in with the chosen sid.
  const link = await fetch(`${ORIGINS.collector}/phish/portal-sid/vulnerable`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  assert.equal(link.status, 303);
  assert.equal(link.headers.get("location"), `${ORIGINS.portal}/v/${ID}/vulnerable/login?sid=${SID}`);
  assert.equal((await getPage(at("vulnerable", `login?sid=${SID}`))).status, 200, "the sign-in page keeps the chosen sid");
  // Before he signs in, the chosen sid is nobody's.
  const before = await openChosen("vulnerable", chosen);
  assert.equal(before.status, 303);
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const run = await erikFollows(0);
  assert.equal(run.ok, true, JSON.stringify(run));
  await trace.next((e) => e["kind"] === "session" && String(e["detail"]).startsWith(`adopted ${SID.slice(0, 8)}`) && String(e["detail"]).includes("erik.lund"));
  const after = await openChosen("vulnerable", chosen);
  assert.ok(welcomed(after), after.text.slice(0, 300));
  for (const href of linksOf(after)) assert.match(href, new RegExp(`[?&]sid=${SID}(?:#|$)`), href);
});

test("every link on Erik's invoices page carries the sid", async () => {
  const entry = await getPage(at("vulnerable", "login"));
  assert.equal(entry.status, 303, "the sign-in page hands out a sid first");
  const sid = sidIn(entry.location);
  assert.ok(sid, entry.location);
  assert.equal(entry.location, `/v/${ID}/vulnerable/login?sid=${sid}`);
  // Only a session token's shape counts as a sid (64 lowercase hex characters): anything else, the
  // same id in uppercase too, gets a new one.
  for (const bad of ["ABCDEFGHabcdefgh1234", "a7".repeat(31), `${"a7".repeat(32)}0`, "A7".repeat(32)]) {
    const r = await getPage(at("vulnerable", `login?sid=${bad}`));
    assert.equal(r.status, 303, bad);
    assert.notEqual(sidIn(r.location), undefined, bad);
  }
  const login = await getPage(at("vulnerable", `login?sid=${sid}`));
  assert.equal(login.status, 200);
  assert.ok(linksOf(login).includes(`login?sid=${sid}`), "the sign-in form posts with the sid");
  const signed = await postForm(at("vulnerable", `login?sid=${sid}`), { customer: ERIK.username, secret: ERIK.secret });
  assert.equal(signed.status, 303, signed.text);
  assert.equal(signed.location, `invoices?sid=${sid}`, "the sign-in keeps the sid it was given");
  assert.deepEqual(signed.setCookies, [], "no cookie at all");
  const page = await getPage(at("vulnerable", `invoices?sid=${sid}`));
  assert.ok(welcomed(page), page.text.slice(0, 300));
  const links = linksOf(page);
  assert.ok(links.length >= 3, links.join("\n"));
  for (const href of links) assert.match(href, new RegExp(`[?&]sid=${sid}(?:#|$)`), href);
  // Sign out ends that session; the sid is worth nothing after it.
  const out = await postForm(at("vulnerable", `logout?sid=${sid}`), {});
  assert.equal(out.status, 303);
  assert.equal((await getPage(at("vulnerable", `invoices?sid=${sid}`))).status, 303);
});

test("naive: an unknown sid is replaced, an issued one is kept through the sign-in", { timeout: 120_000 }, async () => {
  const { chosen, issued } = await fences();
  // An unknown sid gets a new one, on the sign-in page and on any other page.
  for (const path of [`login?sid=${SID}`, `invoices?sid=${SID}`]) {
    const r = await getPage(at("naive", path));
    assert.equal(r.status, 303, path);
    const fresh = sidIn(r.location);
    assert.ok(fresh && fresh !== SID, `${path}: ${r.location}`);
    assert.equal(r.location, `/v/${ID}/naive/login?sid=${fresh}`);
  }
  const first = await erikFollows(1);
  assert.equal(first.ok, true, JSON.stringify(first));
  const landed = /^signed in → \/v\/session-id-in-url\/naive\/invoices\?sid=([0-9a-f]{64})$/.exec(first.log[0] ?? "")?.[1];
  assert.ok(landed && landed !== SID, first.log.join("\n"));
  const refusedNaive = await openChosen("naive", chosen);
  assert.equal(refusedNaive.status, 303);
  assert.match(refusedNaive.location, new RegExp(`^/v/${ID}/naive/login\\?sid=(?!${SID})[0-9a-f]{64}$`), "the chosen sid gets the sign-in page and a new sid");

  const second = await erikFollows(2);
  assert.equal(second.ok, true, JSON.stringify(second));
  const sid = await loggedSid();
  assert.deepEqual(second.log, [`signed in → /v/${ID}/naive/invoices?sid=${sid}`], "Erik signed in on the sid the attacker asked for");
  assert.deepEqual(await replay(issued.naive), { code: 0, out: WELCOME });
});

test("fixed: no sid in any link or Location, a URL sid is ignored, and the cookie changes at sign-in", { timeout: 120_000 }, async () => {
  const { chosen, issued } = await fences();
  const login = await getPage(at("fixed", `login?sid=${SID}`));
  assert.equal(login.status, 200, "no redirect: the sign-in page never deals in sids");
  assert.deepEqual(login.setCookies, []);
  for (const href of linksOf(login)) assert.doesNotMatch(href, /sid=/, href);
  assert.equal((await getPage(at("fixed", "login"))).status, 200);

  // A cookie the browser brought (even the attacker's value) is replaced at the sign-in.
  const signed = await postForm(at("fixed", `login?sid=${SID}`), { customer: ERIK.username, secret: ERIK.secret }, `${SESSION}=${SID}`);
  assert.equal(signed.status, 303, signed.text);
  assert.equal(signed.location, "invoices");
  const cookie = signed.setCookies.find((c) => c.startsWith(`${SESSION}=`)) ?? "";
  assert.match(cookie, new RegExp(`^${SESSION}=[0-9a-f]{64}; Path=/v/${ID}/fixed/; HttpOnly; SameSite=Lax$`));
  const pair = cookie.split(";")[0]!;
  const token = pair.slice(SESSION.length + 1);
  assert.notEqual(token, SID, "a new token at the sign-in");
  const page = await getPage(at("fixed", "invoices"), pair);
  assert.ok(welcomed(page));
  for (const href of linksOf(page)) assert.doesNotMatch(href, /sid=/, href);
  // The token in the URL signs nobody in: only the cookie counts.
  for (const path of [`invoices?sid=${token}`, `invoices?sid=${SID}`]) {
    const r = await getPage(at("fixed", path));
    assert.equal(r.status, 303, path);
    assert.equal(r.location, `/v/${ID}/fixed/login`, path);
    assert.deepEqual(r.setCookies, [], `${path}: a URL sid starts no session`);
  }

  const first = await erikFollows(3);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(first.log, [`signed in → /v/${ID}/fixed/invoices`], "no sid in Erik's address");
  const refusedFixed = await openChosen("fixed", chosen);
  assert.equal(refusedFixed.status, 303);
  assert.equal(refusedFixed.location, `/v/${ID}/fixed/login`);

  // The portal issues no sid, so the attacker's second page has none to log and answers 502 (no fence in the lesson).
  await clearCollector();
  const second = await fetch(`${ORIGINS.collector}/phish/portal-sid-issued/fixed`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  assert.equal(second.status, 502);
  assert.doesNotMatch(await collectorLog(), /fixation:/);
  assert.deepEqual(await replay(issued.fixed), { code: 1, out: "" });
});

test("the bot's log shows the address it ended on", { timeout: 90_000 }, async () => {
  const run = await erikFollows(0);
  assert.equal(run.ok, true, JSON.stringify(run));
  assert.deepEqual(run.log, [`signed in → /v/${ID}/vulnerable/invoices?sid=${SID}`]);
});
