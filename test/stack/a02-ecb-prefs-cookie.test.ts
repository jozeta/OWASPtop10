import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSignIn, postForm, resetA02Portal, traceCursor } from "./helpers.ts";

// ecb-prefs-cookie: Anna's preferences cookie (display name, language and role) is encrypted, and the back
// office trusts its role. Vulnerable is AES-128-ECB (blocks spliced into role=admin), Naive AES-128-CBC with
// a random IV (a bit flip in the block before `&role=customer`), Fixed AES-256-GCM (any change fails
// authentication, the defaults). The terminal saves preferences with Anna's own session in a per-mode jar;
// the Victim pane (Anna signed in there too) lands through the collector's phish/use-cookie page.

const ID = "ecb-prefs-cookie";
const LESSON = "A02/encryption-mode/ecb-cookie.md";
type Mode = "vulnerable" | "naive" | "fixed";
const ANNA = { user: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const PREFS = "nordvik_prefs";
const at = (mode: Mode) => `http://10.68.0.12:3000/v/${ID}/${mode}`;
const signIn = (mode: Mode, jar = `~/${mode}.jar`) => `curl -s -o /dev/null -c ${jar} -d customer=anna.berg -d secret=midsommar-pole-7 ${at(mode)}/login`;
const OWN = { origin: ORIGINS.portal };
const save = (mode: Mode, name: string, jar = `~/${mode}.jar`) => `curl -s -o /dev/null -b ${jar} -c ${jar}${mode === "fixed" ? " -H 'Origin: http://127.0.0.1:8082'" : ""} ${name.includes(" ") ? `--data-urlencode 'name=${name}'` : `-d name=${name}`} -d lang=sv ${at(mode)}/preferences`;
const A32 = "A".repeat(32);
const A16 = "A".repeat(16);
const FLIP = (mode: Mode) => `/opt/tools/ecb-blocks.py flip ~/${mode}.jar --from '&role=customer' --to '&role=admin' | /opt/tools/use-cookie.py ${ID}/${mode}`;
const V_SPLIT = `${signIn("vulnerable")} && ${save("vulnerable", A32)} && /opt/tools/ecb-blocks.py split ~/vulnerable.jar`;
const V_C1 = `${save("vulnerable", "AAAAAAAAAA")} && C1=$(/opt/tools/ecb-blocks.py cookie ~/vulnerable.jar) && /opt/tools/ecb-blocks.py split $C1`;
const V_JOIN = `${save("vulnerable", "admin           xx")} && C2=$(/opt/tools/ecb-blocks.py cookie ~/vulnerable.jar) && /opt/tools/ecb-blocks.py join $C1:0-2 $C2:2 $C2:4 | /opt/tools/use-cookie.py ${ID}/vulnerable`;
const N_FLIP = `${signIn("naive")} && ${save("naive", A16)} && ${FLIP("naive")}`;
const F_FLIP = `${signIn("fixed")} && ${save("fixed", A16)} && ${FLIP("fixed")}`;
/** The vulnerable splice, run against another mode (not a lesson fence: Naive's and Fixed's proof that it fails). */
const splice = (mode: Mode) => [`${signIn(mode)} && ${save(mode, "AAAAAAAAAA")} && C1=$(/opt/tools/ecb-blocks.py cookie ~/${mode}.jar)`, `${save(mode, "admin           xx")} && C2=$(/opt/tools/ecb-blocks.py cookie ~/${mode}.jar) && /opt/tools/ecb-blocks.py join $C1:0-2 $C2:2 $C2:4 | /opt/tools/use-cookie.py ${ID}/${mode}`];

beforeEach(resetA02Portal);
afterEach(() => closeTraceCursors());

const attacker = async (...lines: string[]) => {
  const r = await inAttacker(lines);
  return { code: r.code, out: r.stdout.trim(), err: r.stderr.trim() };
};

/** The Victim pane's side: Anna signed in, then the attacker's page sets the stashed cookie and the landing is followed. */
async function land(mode: Mode): Promise<{ prefs: string; session: string; to: string; status: number; text: string }> {
  const page = await fetch(`${ORIGINS.collector}/phish/use-cookie/${mode}`, { redirect: "manual" });
  assert.equal(page.status, 303, `${mode}: something is stashed`);
  const set = page.headers.getSetCookie()[0]!;
  assert.match(set, new RegExp(`^${PREFS}=[A-Za-z0-9_-]+; Path=/v/${ID}/${mode}/; HttpOnly; SameSite=Lax$`));
  assert.equal(page.headers.get("location"), `${ORIGINS.portal}/v/${ID}/${mode}/backoffice`);
  const prefs = set.split(";")[0]!;
  const session = await portalSignIn(portalBase(ID, mode), ANNA.user, ANNA.secret);
  const cookies = `${session}; ${prefs}`;
  const office = await getPage(page.headers.get("location")!, cookies);
  assert.equal(office.status, 303, office.text);
  const next = await getPage(new URL(office.location, `${ORIGINS.portal}/`).href, cookies);
  return { prefs, session, to: office.location, status: next.status, text: next.text };
}

test("the lesson's fences are the ones these tests replay", async () => {
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), [V_SPLIT, V_C1, V_JOIN, N_FLIP, F_FLIP]);
  assert.deepEqual(await demoFences(LESSON, "victim"), [ANNA.user, ANNA.secret, ANNA.user, ANNA.secret, ANNA.user, ANNA.secret]);
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), ["phish/use-cookie", "phish/use-cookie", "phish/use-cookie"]);
});

test("vulnerable: a 32-A display name gives two identical blocks", async () => {
  const r = await attacker(V_SPLIT);
  assert.equal(r.code, 0, r.err);
  const lines = r.out.split("\n");
  assert.match(lines[3]!, /^3 [0-9a-f]{8} = block 2$/, r.out);
  assert.equal(lines.at(-1), "Blocks 2 and 3 are identical: the same 16 bytes in give the same 16 bytes out.");
});

test("vulnerable: two saved names spliced into role=admin open the back office with every customer", async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const r = await attacker(V_SPLIT, V_C1, V_JOIN);
  assert.equal(r.code, 0, r.err);
  const l = await land("vulnerable");
  assert.equal(l.to, `/v/${ID}/vulnerable/admin`);
  assert.equal(l.status, 200);
  assert.match(l.text, /Hello, AAAAAAAAAA</);
  assert.match(l.text, /<span class="role">admin<\/span>/);
  assert.match(l.text, /erik\.lund@/, "the customer list");
  await trace.next((e) => e["kind"] === "note" && e["detail"] === "prefs cookie: AES-128-ECB, decrypted role=admin");
});

test("vulnerable: a role of adminx (trimmed or not) is not admin", async () => {
  const r = await attacker(
    `${signIn("vulnerable")} && ${save("vulnerable", "AAAAAAAAAA")} && C1=$(/opt/tools/ecb-blocks.py cookie ~/vulnerable.jar)`,
    `${save("vulnerable", "adminx          xx")} && C2=$(/opt/tools/ecb-blocks.py cookie ~/vulnerable.jar) && /opt/tools/ecb-blocks.py join $C1:0-2 $C2:2 $C2:4 | /opt/tools/use-cookie.py ${ID}/vulnerable`,
  );
  assert.equal(r.code, 0, r.err);
  const l = await land("vulnerable");
  assert.equal(l.to, `/v/${ID}/vulnerable/preferences`);
  assert.equal(l.status, 200);
});

test("naive: the 32-A save repeats no block", async () => {
  const r = await attacker(`${signIn("naive")} && ${save("naive", A32)} && /opt/tools/ecb-blocks.py split ~/naive.jar`);
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.out, /= block/);
  assert.equal(r.out.split("\n").at(-1), "No two blocks are the same.");
});

test("naive: the vulnerable splice opens no back office, only the default preferences", async () => {
  const r = await attacker(...splice("naive"));
  assert.equal(r.code, 0, r.err);
  const l = await land("naive");
  assert.equal(l.to, `/v/${ID}/naive/preferences`);
  assert.equal(l.status, 200);
  assert.match(l.text, /Hello, Anna Berg</);
});

test("naive: flipping the block before &role=customer opens the back office, its greeting garbled", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  const r = await attacker(N_FLIP);
  assert.equal(r.code, 0, r.err);
  const l = await land("naive");
  assert.equal(l.to, `/v/${ID}/naive/admin`);
  assert.equal(l.status, 200);
  assert.match(l.text, /erik\.lund@/);
  const hello = /<span class="greeting">Hello, ([^<]*)<\/span>/.exec(l.text)?.[1];
  assert.ok(hello !== undefined, "the back office greets by the display name");
  assert.notEqual(hello, A16, "the name block took the flip and is noise");
  await trace.next((e) => e["kind"] === "note" && e["detail"] === "prefs cookie: AES-128-CBC, decrypted role=admin");
});

test("fixed: the flip and the splice each land on the default preferences, traced as failed authentication", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const f = await attacker(F_FLIP);
  assert.equal(f.code, 0, f.err);
  const flipped = await land("fixed");
  assert.equal(flipped.to, `/v/${ID}/fixed/preferences`);
  assert.equal(flipped.status, 200);
  assert.match(flipped.text, /Hello, Anna Berg</);
  await trace.next((e) => e["kind"] === "note" && e["detail"] === "fixed: prefs cookie failed authentication → defaults");
  // ecb-blocks.py join refuses a GCM cookie (not whole blocks), so the splice is cut here, at the same offsets.
  const one = await attacker(`${signIn("fixed")} && ${save("fixed", "AAAAAAAAAA")} && /opt/tools/ecb-blocks.py cookie ~/fixed.jar`);
  const two = await attacker(`${save("fixed", "admin           xx")} && /opt/tools/ecb-blocks.py cookie ~/fixed.jar`);
  const [c1, c2] = [Buffer.from(one.out, "base64url"), Buffer.from(two.out, "base64url")];
  const spliced = Buffer.concat([c1.subarray(0, 48), c2.subarray(32, 48), c2.subarray(64)]).toString("base64url");
  const stash = await attacker(`/opt/tools/use-cookie.py ${ID}/fixed ${spliced}`);
  assert.equal(stash.code, 0, stash.err);
  const pasted = await land("fixed");
  assert.equal(pasted.to, `/v/${ID}/fixed/preferences`);
  assert.match(pasted.text, /Hello, Anna Berg</);
});

test("fixed: a display name and language saved in Preferences are kept on reload and on the Overview", async () => {
  const base = portalBase(ID, "fixed");
  const session = await portalSignIn(base, ANNA.user, ANNA.secret);
  const saved = await postForm(`${base}/preferences`, { name: "Anna i Fjällstugan", lang: "en" }, session, OWN);
  assert.equal(saved.status, 200);
  assert.match(saved.text, /Your preferences are saved/);
  const prefs = saved.setCookies.find((c) => c.startsWith(`${PREFS}=`))!.split(";")[0]!;
  const reload = await getPage(`${base}/preferences`, `${session}; ${prefs}`);
  assert.match(reload.text, /Hello, Anna i Fjällstugan</);
  assert.match(reload.text, /<option value="en" selected>/);
  assert.match((await getPage(`${base}/overview`, `${session}; ${prefs}`)).text, /Hello, Anna i Fjällstugan</);
});

test("the admin display name is saved as typed, spaces and all, in every mode", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const base = portalBase(ID, mode);
    const session = await portalSignIn(base, ANNA.user, ANNA.secret);
    const saved = await postForm(`${base}/preferences`, { name: "admin           xx", lang: "sv" }, session, OWN);
    assert.match(saved.text, /value="admin {11}xx"/, mode);
  }
});

test("Review Focus 2: malformed cookies answer 200 with the defaults in every mode, never 500", async () => {
  const bad = ["!!!", "AAAA", Buffer.alloc(15, 1).toString("base64url"), Buffer.alloc(17, 2).toString("base64url"), Buffer.alloc(64, 0xff).toString("base64url"), "%ZZ", "a".repeat(3000)];
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const base = portalBase(ID, mode);
    const session = await portalSignIn(base, ANNA.user, ANNA.secret);
    for (const v of bad) {
      for (const path of ["preferences", "overview"]) {
        const r = await getPage(`${base}/${path}`, `${session}; ${PREFS}=${v}`);
        assert.equal(r.status, 200, `${mode} ${path} ${v.slice(0, 12)}`);
        assert.match(r.text, /Hello, Anna Berg</, `${mode} ${path}`);
      }
      const b = await getPage(`${base}/backoffice`, `${session}; ${PREFS}=${v}`);
      assert.equal(b.status, 303);
      assert.match(b.location, /\/preferences$/);
    }
  }
});

test("a cookie from another mode or another customer is ignored", async () => {
  const cookieOf = async (mode: Mode, user: string, secret: string) => {
    const base = portalBase(ID, mode);
    const session = await portalSignIn(base, user, secret);
    const saved = await postForm(`${base}/preferences`, { name: "Someone Else", lang: "sv" }, session, OWN);
    return saved.setCookies.find((c) => c.startsWith(`${PREFS}=`))!.split(";")[0]!;
  };
  for (const [from, to] of [["vulnerable", "naive"], ["naive", "fixed"], ["fixed", "vulnerable"], ["vulnerable", "fixed"]] as const) {
    const foreign = await cookieOf(from, ANNA.user, ANNA.secret);
    const session = await portalSignIn(portalBase(ID, to), ANNA.user, ANNA.secret);
    const r = await getPage(`${portalBase(ID, to)}/overview`, `${session}; ${foreign}`);
    assert.match(r.text, /Hello, Anna Berg</, `${from} cookie on ${to}`);
  }
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const eriks = await cookieOf(mode, "erik.lund", "lingonberry-2021"); // secret-scan:allow
    const session = await portalSignIn(portalBase(ID, mode), ANNA.user, ANNA.secret);
    const r = await getPage(`${portalBase(ID, mode)}/overview`, `${session}; ${eriks}`);
    assert.match(r.text, /Hello, Anna Berg</, `Erik's ${mode} cookie on Anna's session`);
  }
});
