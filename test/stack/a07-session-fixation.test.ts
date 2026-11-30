import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A07_STAFF, ORIGINS, clearCollector, clearIntranetTmp, closeTraceCursors, collectorLog, demoFences, getPage, inAttacker, intranetBase, intranetExec, intranetSignIn, postForm, presenterApi, traceCursor } from "./helpers.ts";

// session-fixation: the intranet's staff sign-in (signin.php), where a mode decides how the session
// starts and what the sign-in does with its id. The attacker's link (the collector's phish/sso) tosses
// a NORDVIK_SSO cookie the attacker chose; phish/sso-issued first asks the intranet for a real id.
// Vulnerable adopts any id and keeps it; Naive (strict mode) adopts only ids it issued, and keeps them;
// Fixed issues a new id at the sign-in.

const ID = "session-fixation";
const LESSON = "A07/session-management/fixation.md";
const HENRIK = A07_STAFF.find((s) => s.username === "henrik.dahl")!;
const CHOSEN = "fixatedbyattacker7a7a7a7a7a7a7a7";
const SIGNED_IN = "Signed in as <strong>henrik.dahl";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];

const issuedFence = (mode: "naive" | "fixed") =>
  `sid=$(grep -o 'fixation: NORDVIK_SSO=[A-Za-z0-9,-]*' ~/collector.log | tail -1 | cut -d= -f2); curl -s -b "NORDVIK_SSO=$sid" http://intranet:8080/v/${ID}/${mode}/ | grep -o 'Signed in as <strong>[^<]*' | sed 's/<[^>]*>//g'`;

/** The lesson's attacker fences: the issued id's replay for Naive and Fixed (the chosen id is replayed in the Victim pane). */
async function fences(): Promise<Record<"naive" | "fixed", string>> {
  const f = await demoFences(LESSON);
  assert.deepEqual(f, [issuedFence("naive"), issuedFence("fixed")]);
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), ["phish/sso", "phish/sso"], "Vulnerable and Naive open the chosen-id link in the attacker's browser");
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["./", "./"], "then the directory in the same browser");
  return { naive: f[0]!, fixed: f[1]! };
}

/** The lesson's victim-bot fences, in order: [mode, link]. */
const BOT = [["vulnerable", "phish/sso"], ["naive", "phish/sso"], ["naive", "phish/sso-issued"], ["fixed", "phish/sso-issued"]] as const;

/** Has the victim bot (Henrik) follow the lesson's n-th victim-bot fence's link and sign in, for that fence's mode. */
async function henrikFollows(index: number): Promise<void> {
  const bots = await demoFences(LESSON, "victim-bot");
  assert.deepEqual(bots, BOT.map(([, link]) => `henrik-follows-attacker-link ${link}`));
  const mode = BOT[index]![0];
  const r = await presenterApi("/api/victim/run", { variant: ID, mode, step: 2, index });
  assert.equal(r.status, 200, r.text);
  const result = JSON.parse(r.text) as { ok: boolean; log: string[] };
  assert.equal(result.ok, true, r.text);
  assert.deepEqual(result.log, [`signed in → /v/${ID}/${mode}/`], r.text);
}

/**
 * The Victim pane as the attacker's browser: the collector's phish/sso page for `mode` (its cookie), then the
 * intranet's sign-in page it redirects to. Returns the NORDVIK_SSO value the browser holds afterwards.
 */
async function attackerBrowserOpensLink(mode: Mode): Promise<string> {
  const link = await fetch(`${ORIGINS.collector}/phish/sso/${mode}`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  assert.equal(link.status, 303);
  assert.equal(link.headers.get("location"), `${ORIGINS.intranet}/v/${ID}/${mode}/sso/login`);
  const tossed = /^NORDVIK_SSO=([^;]+);/.exec(link.headers.get("set-cookie") ?? "")?.[1];
  assert.equal(tossed, CHOSEN);
  const page = await getPage(`${intranetBase(ID, mode)}sso/login`, `NORDVIK_SSO=${CHOSEN}`);
  assert.equal(page.status, 200);
  const renewed = page.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("NORDVIK_SSO="));
  return renewed ? renewed.slice("NORDVIK_SSO=".length) : CHOSEN;
}

/** The directory (the victim-link `./`) in the attacker's browser holding `id`: Henrik's page, or the sign-in redirect. */
async function directory(mode: Mode, id: string): Promise<{ signedIn: boolean; location: string }> {
  const page = await getPage(intranetBase(ID, mode), `NORDVIK_SSO=${id}`);
  return { signedIn: page.status === 200 && page.text.includes(SIGNED_IN), location: page.location };
}

/** A lesson fence from the attacker box: what grep printed (its exit code is 1 when it found nothing). */
async function replay(fence: string): Promise<{ code: number; out: string }> {
  const r = await inAttacker([fence]);
  return { code: r.code, out: r.stdout.trim() };
}

/** The id the collector's phish/sso-issued page logged last. */
async function loggedId(): Promise<string> {
  const id = [...(await collectorLog()).matchAll(/fixation: NORDVIK_SSO=([A-Za-z0-9,-]+)$/gm)].at(-1)?.[1];
  assert.ok(id && id !== CHOSEN, "the collector logged an id the intranet issued");
  return id;
}

/** The session event the sign-in writes: `signed in: henrik.dahl, session <first 8 characters>`. */
const signedInEvent = (mode: Mode) => (e: Record<string, unknown>) => e["mode"] === mode && e["kind"] === "session" && String(e["detail"]).startsWith("signed in: henrik.dahl, session ");
const shortId = (e: Record<string, unknown>) => String(e["detail"]).slice("signed in: henrik.dahl, session ".length);

/** Whether the mode's session store has a file for `id` (checked inside the intranet container). */
async function sessionFileExists(mode: Mode, id: string): Promise<boolean> {
  assert.match(id, /^[A-Za-z0-9,-]{22,128}$/);
  const r = await intranetExec(`echo (int) is_file('/tmp/nordvik-sso-sessions/${ID}-${mode}/sess_${id}');`);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout === "1";
}

beforeEach(async () => {
  await clearIntranetTmp();
  await clearCollector();
});
afterEach(() => closeTraceCursors());

test("PHP strict mode is off by default in this image", async () => {
  const r = await intranetExec("echo ini_get('session.use_strict_mode');");
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "0", "the lesson's premise: PHP adopts any session id unless told otherwise");
});

test("every mode: the sign-in page starts a session, a wrong password, Henrik signs in and out", async () => {
  for (const mode of MODES) {
    const page = await getPage(`${intranetBase(ID, mode)}sso/login`);
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Nordvik sign-in<\/h1>/, mode);
    assert.doesNotMatch(page.text, /type="password"/, mode);
    assert.match(page.setCookies.join("\n"), new RegExp(`^NORDVIK_SSO=[A-Za-z0-9,-]{22,}; path=/v/${ID}/${mode}/; HttpOnly; SameSite=Lax$`, "m"), `${mode}: a session on the mode's path`);
    const wrong = await postForm(`${intranetBase(ID, mode)}sso/login`, { staff: HENRIK.username, secret: "not-his-password" });
    assert.equal(wrong.status, 200, mode);
    assert.match(wrong.text, /Wrong staff ID or password\./, mode);
    const cookie = await intranetSignIn(intranetBase(ID, mode), HENRIK.username, HENRIK.secret);
    const home = await getPage(intranetBase(ID, mode), cookie);
    assert.equal(home.status, 200, mode);
    assert.match(home.text, /Signed in as <strong>henrik\.dahl<\/strong>/, mode);
    const out = await postForm(`${intranetBase(ID, mode)}sso/logout`, {}, cookie);
    assert.equal(out.status, 303, mode);
    assert.equal((await getPage(intranetBase(ID, mode), cookie)).location, `/v/${ID}/${mode}/sso/login`, `${mode}: signed out`);
  }
  // A mode's session signs nobody in to another mode.
  const cookie = await intranetSignIn(intranetBase(ID, "vulnerable"), HENRIK.username, HENRIK.secret);
  assert.equal((await getPage(intranetBase(ID, "naive"), cookie)).status, 303);
});

test("vulnerable: the tossed id becomes Henrik's session, and the attacker's browser opens his directory", { timeout: 90_000 }, async () => {
  await fences();
  const held = await attackerBrowserOpensLink("vulnerable");
  assert.equal(held, CHOSEN, "without strict mode the sign-in page keeps the planted id");
  // Before he signs in, the chosen id is nobody's.
  assert.deepEqual(await directory("vulnerable", held), { signedIn: false, location: `/v/${ID}/vulnerable/sso/login` });
  const trace = await traceCursor(ID, "intranet", "vulnerable");
  await henrikFollows(0);
  await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "session" && e["detail"] === `session ${CHOSEN.slice(0, 8)} (the id the browser brought)`);
  const signedIn = await trace.next(signedInEvent("vulnerable"));
  assert.equal(shortId(signedIn), CHOSEN.slice(0, 8), "Henrik's session is the attacker's id");
  assert.deepEqual(await directory("vulnerable", held), { signedIn: true, location: "" });
});

test("naive: strict mode replaces an unknown id, so the chosen id is useless", { timeout: 90_000 }, async () => {
  await fences();
  const held = await attackerBrowserOpensLink("naive");
  assert.notEqual(held, CHOSEN, "strict mode hands the attacker's browser a new id");
  const trace = await traceCursor(ID, "intranet", "naive");
  await henrikFollows(1);
  await trace.next((e) => e["mode"] === "naive" && e["kind"] === "session" && /^session [A-Za-z0-9,-]{8} \(a new id\)$/.test(String(e["detail"])));
  const signedIn = await trace.next(signedInEvent("naive"));
  assert.notEqual(shortId(signedIn), CHOSEN.slice(0, 8));
  for (const id of [held, CHOSEN]) assert.deepEqual(await directory("naive", id), { signedIn: false, location: `/v/${ID}/naive/sso/login` }, "the attacker gets the sign-in page");
});

test("naive: an id the intranet issued is kept through the sign-in", { timeout: 90_000 }, async () => {
  const issued = await fences();
  const trace = await traceCursor(ID, "intranet", "naive");
  await henrikFollows(2);
  const id = await loggedId();
  const signedIn = await trace.next(signedInEvent("naive"));
  assert.equal(shortId(signedIn), id.slice(0, 8), "Henrik signed in with the id the attacker asked for");
  assert.deepEqual(await replay(issued.naive), { code: 0, out: "Signed in as henrik.dahl" }, "the line without its tags");
});

test("fixed: the id changes at sign-in for both links, and the old one is signed out", { timeout: 120_000 }, async () => {
  const issued = await fences();
  // The chosen id (no fence in Fixed): Henrik signs in on a page that brought it, and it is worth nothing after.
  const page = await getPage(`${intranetBase(ID, "fixed")}sso/login`, `NORDVIK_SSO=${CHOSEN}`);
  const given = page.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("NORDVIK_SSO="));
  assert.ok(given && given !== `NORDVIK_SSO=${CHOSEN}`, "strict mode refuses the made-up id");
  assert.equal((await postForm(`${intranetBase(ID, "fixed")}sso/login`, { staff: HENRIK.username, secret: HENRIK.secret }, `NORDVIK_SSO=${CHOSEN}`)).status, 303);
  assert.deepEqual(await directory("fixed", CHOSEN), { signedIn: false, location: `/v/${ID}/fixed/sso/login` });

  const trace = await traceCursor(ID, "intranet", "fixed");
  await henrikFollows(3);
  const id = await loggedId();
  // The issued id was a real session until he signed in: the sign-in kept the data, not the id.
  await trace.next((e) => e["mode"] === "fixed" && e["kind"] === "session" && e["detail"] === `session ${id.slice(0, 8)} (the id the browser brought)`);
  const second = await trace.next(signedInEvent("fixed"));
  assert.notEqual(shortId(second), id.slice(0, 8), "a new id at the sign-in");
  assert.deepEqual(await replay(issued.fixed), { code: 0, out: "" }, "sed ends the pipeline: nothing printed, exit 0");
  const old = await getPage(intranetBase(ID, "fixed"), `NORDVIK_SSO=${id}`);
  assert.equal(old.status, 303, "the old id is signed out");
  assert.equal(old.location, `/v/${ID}/fixed/sso/login`);
  // Deleted, not only left behind: the file is gone, and on the sign-in page strict mode gives the old id a new one.
  assert.equal(await sessionFileExists("fixed", id), false, "the old session file is deleted");
  const again = await getPage(`${intranetBase(ID, "fixed")}sso/login`, `NORDVIK_SSO=${id}`);
  const renewed = again.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("NORDVIK_SSO="));
  assert.ok(renewed && renewed !== `NORDVIK_SSO=${id}`, "the old id is unknown now: a new cookie");
});

test("fixed: an id issued before the sign-in no longer exists after it", async () => {
  const page = await getPage(`${intranetBase(ID, "fixed")}sso/login`);
  const before = page.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("NORDVIK_SSO="))!;
  assert.ok(before, page.setCookies.join("\n"));
  const beforeId = before.slice("NORDVIK_SSO=".length);
  assert.equal(await sessionFileExists("fixed", beforeId), true, "the sign-in page made a session file");
  const signed = await postForm(`${intranetBase(ID, "fixed")}sso/login`, { staff: HENRIK.username, secret: HENRIK.secret }, before);
  assert.equal(signed.status, 303);
  assert.equal(await sessionFileExists("fixed", beforeId), false, "session_regenerate_id(true) deleted the old session");
  const after = signed.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("NORDVIK_SSO="));
  assert.ok(after && after !== before, "the sign-in sends a new id");
  assert.match((await getPage(intranetBase(ID, "fixed"), after)).text, /Signed in as <strong>henrik\.dahl<\/strong>/);
  assert.equal((await getPage(intranetBase(ID, "fixed"), before)).status, 303, "the id from before is worth nothing");
});

test("vulnerable and naive keep the id through the sign-in; a planted unknown id is adopted only by vulnerable", async () => {
  for (const mode of ["vulnerable", "naive"] as const) {
    const page = await getPage(`${intranetBase(ID, mode)}sso/login`);
    const before = page.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("NORDVIK_SSO="))!;
    const signed = await postForm(`${intranetBase(ID, mode)}sso/login`, { staff: HENRIK.username, secret: HENRIK.secret }, before);
    assert.equal(signed.status, 303, mode);
    assert.deepEqual(signed.setCookies, [], `${mode}: no new id at the sign-in`);
    assert.match((await getPage(intranetBase(ID, mode), before)).text, /Signed in as <strong>henrik\.dahl<\/strong>/, mode);
  }
  for (const mode of MODES) {
    const planted = `NORDVIK_SSO=planted${mode}7a7a7a7a7a7a7a7a7a`;
    const page = await getPage(`${intranetBase(ID, mode)}sso/login`, planted);
    const sent = page.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("NORDVIK_SSO="));
    if (mode === "vulnerable") assert.equal(sent, undefined, "vulnerable keeps the planted id (no new cookie)");
    else assert.ok(sent && sent !== planted, `${mode}: strict mode sends a new id`);
  }
});

test("every mode: a cookie PHP refuses is expired and the sign-in page shown again, never an error", async () => {
  for (const bad of ["NORDVIK_SSO=bad.id", `NORDVIK_SSO=${"a".repeat(300)}`]) {
    for (const mode of MODES) {
      const what = `${mode}, ${bad.slice(0, 20)}`;
      const page = await getPage(`${intranetBase(ID, mode)}sso/login`, bad);
      assert.equal(page.status, 200, what);
      assert.match(page.text, /<form class="signin-form"/, what);
      const signed = await postForm(`${intranetBase(ID, mode)}sso/login`, { staff: HENRIK.username, secret: HENRIK.secret }, bad);
      assert.notEqual(signed.status, 500, what);
      if (signed.status === 303) {
        // Strict mode replaced the id: a session with a new id that PHP issued.
        assert.match(signed.setCookies.join("\n"), /^NORDVIK_SSO=[A-Za-z0-9,-]{22,}; path=/m, what);
        continue;
      }
      assert.equal(mode, "vulnerable", `${what}: only the mode without strict mode can fail to start a session`);
      assert.equal(signed.status, 200, what);
      assert.match(signed.text, /<form class="signin-form"/, `${what}: the sign-in page again`);
      assert.match(signed.setCookies.join("\n"), /^NORDVIK_SSO=deleted; expires=[^;]+; Max-Age=0; path=\/v\/session-fixation\/vulnerable\/; HttpOnly; SameSite=Lax$/m, `${what}: the cookie is expired`);
      assert.match(page.setCookies.join("\n"), /^NORDVIK_SSO=deleted;/m, `${what}: on the sign-in page too`);
    }
  }
});
