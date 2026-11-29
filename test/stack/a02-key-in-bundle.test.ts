import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, closeTraceCursors, demoFences, getPage, inAttacker, postForm, resetA02Shop, traceCursor } from "./helpers.ts";

// key-in-bundle: the Nordvik Club's points are signed with an HMAC key. Vulnerable ships it in the app's
// script, Naive serves it from api/club/config to any signed-in member, Fixed has no client key and lets
// only staff change points. The exploit lands on Anna's real Club page (Gold, 104 120 points).

const ID = "key-in-bundle";
const LESSON = "A02/key-management/key-in-bundle.md";
const KEY = "DEMO-CLUB-SIGNING-KEY-NOT-REAL"; // secret-scan:allow
type Mode = "vulnerable" | "naive" | "fixed";
const base = (mode: Mode) => `${ORIGINS.shop}/v/${ID}/${mode}`;
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const STAFF = { customer: "admin", secret: "nordvik-admin-demo-only" }; // secret-scan:allow

const ATTACKER = await demoFences(LESSON);
const LINKS = await demoFences(LESSON, "victim-link");
/** The lesson's attacker-terminal fence of a mode. */
const fenceOf = (mode: Mode): string => {
  const found = ATTACKER.filter((l) => l.includes(`/v/${ID}/${mode}/`));
  assert.equal(found.length, 1, `one fence for ${mode}`);
  return found[0]!;
};
const attacker = async (line: string) => {
  const r = await inAttacker([line], 60_000);
  return { code: r.code, out: `${r.stdout}${r.stderr}` };
};

beforeEach(resetA02Shop);
afterEach(closeTraceCursors);

async function signIn(mode: Mode, who: { customer: string; secret: string } = ANNA): Promise<string> {
  const r = await postForm(`${base(mode)}/login`, who);
  assert.equal(r.status, 303, `${mode}: sign-in as ${who.customer}`);
  const pair = r.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("nordvik_session="));
  assert.ok(pair, "a session cookie");
  return pair;
}
const clubText = async (mode: Mode, cookie: string): Promise<string> => {
  const r = await getPage(`${base(mode)}/club`, cookie);
  assert.equal(r.status, 200, `${mode}: club page`);
  return r.text;
};
const signed = (text: string) => ({ tier: /<span class="badge">(\w+)<\/span>/.exec(text)?.[1], points: /([\d ]+) points/.exec(text)?.[1] });
const SHOP_ORIGIN = ORIGINS.shop;
const post = async (mode: Mode, cookie: string | undefined, body: string, headers: Record<string, string> = {}) => {
  const res = await fetch(`${base(mode)}/api/club/points`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers }, body, redirect: "manual" });
  return { status: res.status, text: await res.text() };
};

test("the lesson's fences are the ones these tests replay", () => {
  assert.equal(ATTACKER.length, 3);
  assert.deepEqual(LINKS, ["login", "club/app.js", "club", "club/app.js", "api/club/config", "club", "club/app.js", "api/club/config", "club"]);
  assert.match(fenceOf("vulnerable"), /club\/app\.js \| grep -o '"signingKey":"\[\^"\]\*' \| cut -d'"' -f4 \| \/opt\/tools\/club-sign\.py --key - --jar ~\/vulnerable\.jar \S+ anna\.berg 100000$/);
  assert.match(fenceOf("naive"), /api\/club\/config \| grep -o .* \| \/opt\/tools\/club-sign\.py --key - --jar ~\/naive\.jar \S+ anna\.berg 100000$/);
  assert.match(fenceOf("fixed"), new RegExp(`club-sign\\.py --key ${KEY} --jar ~/fixed\\.jar \\S+ anna\\.berg 100000$`));
});

test("club/app.js answers 302 to the hashed script of its own mode, and only that name is served", async () => {
  const names: string[] = [];
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const alias = await getPage(`${base(mode)}/club/app.js`);
    assert.equal(alias.status, 302, mode);
    assert.match(alias.location, /^app\.[0-9a-f]{8}\.js$/, mode);
    names.push(alias.location);
    const script = await fetch(`${base(mode)}/club/${alias.location}`);
    assert.equal(script.status, 200, mode);
    assert.match(script.headers.get("content-type") ?? "", /javascript/);
    assert.match(await script.text(), /^const CLUB_CONFIG = \{.*\};\n/, mode);
    assert.equal((await getPage(`${base(mode)}/club/app.00000000.js`)).status, 404, mode);
  }
  assert.equal(new Set(names).size, 2, "the key changes the hash; Naive and Fixed ship the same empty config");
  assert.notEqual(names[0], names[1]);
});

test("vulnerable: the key is on screen in the script, and signing a grant with it takes Anna to Gold", async () => {
  const alias = await getPage(`${base("vulnerable")}/club/app.js`);
  const script = (await getPage(`${base("vulnerable")}/club/${alias.location}`)).text;
  assert.ok(script.startsWith(`const CLUB_CONFIG = {"signingKey":"${KEY}"};\n`), script.slice(0, 120));
  const cookie = await signIn("vulnerable");
  const before = signed(await clubText("vulnerable", cookie));
  assert.deepEqual(before, { tier: "Silver", points: "4 120" });
  const trace = await traceCursor(ID, "shop", "vulnerable");
  const run = await attacker(fenceOf("vulnerable"));
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /^body: \{"member":"anna\.berg","points":100000,"reason":"goodwill"\}$/m);
  assert.match(run.out, /^signature: [0-9a-f]{64}$/m);
  assert.match(run.out, /^status: 200$/m);
  assert.deepEqual(signed(await clubText("vulnerable", cookie)), { tier: "Gold", points: "104 120" });
  const event = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "note" && /club points: \+100000 for anna\.berg/.test(String(e["detail"])), 10_000);
  assert.match(String(event["detail"]), /104120 points, Gold/);
});

test("vulnerable: a wrong signature, no signature and no session are refused", async () => {
  const cookie = await signIn("vulnerable");
  const body = '{"member":"anna.berg","points":100000,"reason":"x"}';
  assert.equal((await post("vulnerable", cookie, body, { "x-nordvik-signature": "0".repeat(64) })).status, 403);
  assert.equal((await post("vulnerable", cookie, body)).status, 403);
  assert.equal((await post("vulnerable", undefined, body, { "x-nordvik-signature": "0".repeat(64) })).status, 401);
  assert.deepEqual(signed(await clubText("vulnerable", cookie)), { tier: "Silver", points: "4 120" });
});

test("naive: no key in the script, the config API hands it to a signed-in member only, and the same signing reaches Gold", async () => {
  const alias = await getPage(`${base("naive")}/club/app.js`);
  const script = (await getPage(`${base("naive")}/club/${alias.location}`)).text;
  assert.ok(script.startsWith("const CLUB_CONFIG = {};\n"));
  assert.doesNotMatch(script, new RegExp(KEY));
  // the plain attack (Vulnerable's pipeline, pointed at Naive's script) finds no key to sign with
  const plain = await attacker(fenceOf("vulnerable").replaceAll("/vulnerable/", "/naive/").replaceAll("vulnerable.jar", "naive.jar"));
  assert.notEqual(plain.code, 0, plain.out);
  assert.match(plain.out, /the key is empty/);
  assert.equal((await getPage(`${base("naive")}/api/club/config`)).status, 401);
  const cookie = await signIn("naive");
  const config = await getPage(`${base("naive")}/api/club/config`, cookie);
  assert.equal(config.status, 200);
  assert.deepEqual(JSON.parse(config.text), { signingKey: KEY });
  assert.deepEqual(signed(await clubText("naive", cookie)), { tier: "Silver", points: "4 120" });
  const run = await attacker(fenceOf("naive"));
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /^status: 200$/m);
  assert.deepEqual(signed(await clubText("naive", cookie)), { tier: "Gold", points: "104 120" });
});

test("fixed: no key anywhere, no config route, the old key is refused with 403 and Anna's points stay", async () => {
  const alias = await getPage(`${base("fixed")}/club/app.js`);
  const script = (await getPage(`${base("fixed")}/club/${alias.location}`)).text;
  assert.ok(script.startsWith("const CLUB_CONFIG = {};\n"));
  assert.doesNotMatch(script, new RegExp(KEY));
  const cookie = await signIn("fixed");
  assert.equal((await getPage(`${base("fixed")}/api/club/config`, cookie)).status, 404);
  const run = await attacker(fenceOf("fixed"));
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /^status: 403$/m);
  assert.match(run.out, /^\{"error":"Only Nordvik staff can change points\."\}$/m);
  assert.deepEqual(signed(await clubText("fixed", cookie)), { tier: "Silver", points: "4 120" });
  assert.equal((await post("fixed", undefined, "{}")).status, 401);
});

test("fixed: a staff session changes points without any signature, and the member sees them (the legitimate flow)", async () => {
  const staff = await signIn("fixed", STAFF);
  const r = await post("fixed", staff, '{"member":"anna.berg","points":6000,"reason":"order bonus"}', { origin: SHOP_ORIGIN });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(JSON.parse(r.text), { ok: true, member: "anna.berg", points: 10120, tier: "Gold" });
  assert.deepEqual(signed(await clubText("fixed", await signIn("fixed"))), { tier: "Gold", points: "10 120" });
});

test("fixed: a cross-site form post cannot make a signed-in admin grant points (content type and exact Origin)", async () => {
  const staff = await signIn("fixed", STAFF);
  const body = '{"member":"anna.berg","points":6000,"reason":"csrf"}';
  const refused = { status: 403, text: '{"error":"Only Nordvik staff can change points."}' };
  // a text/plain form from the attacker's collector (same site, another port) with the admin's cookie
  assert.deepEqual(await post("fixed", staff, body, { "content-type": "text/plain", origin: ORIGINS.collector }), refused);
  assert.deepEqual(await post("fixed", staff, body, { "content-type": "text/plain", origin: SHOP_ORIGIN }), refused, "right Origin, wrong content type");
  assert.deepEqual(await post("fixed", staff, body, { origin: ORIGINS.collector }), refused, "JSON from a foreign Origin");
  assert.deepEqual(await post("fixed", staff, body, { origin: "null" }), refused);
  assert.deepEqual(await post("fixed", staff, body), refused, "no Origin");
  assert.deepEqual(signed(await clubText("fixed", await signIn("fixed"))), { tier: "Silver", points: "4 120" });
  assert.equal((await post("fixed", staff, body, { origin: SHOP_ORIGIN })).status, 200, "the right Origin and JSON work");
});

test("the session cookie is scoped to the lesson's path, and another shop variant's session is not accepted here", async () => {
  const r = await postForm(`${base("fixed")}/login`, ANNA);
  assert.match(r.setCookies[0]!, /; Path=\/v\/key-in-bundle\/;/);
  const other = await postForm(`${ORIGINS.shop}/v/md5-unsalted/vulnerable/login`, ANNA);
  const foreign = other.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("nordvik_session="))!;
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    assert.equal((await getPage(`${base(mode)}/club`, foreign)).status, 303, mode);
    assert.equal((await post(mode, foreign, "{}")).status, 401, mode);
  }
});

test("a grant in one mode never shows in another, and the shared sign-in works for every mode's Club page", async () => {
  const cookie = await signIn("vulnerable");
  assert.equal((await attacker(fenceOf("vulnerable"))).code, 0);
  assert.equal(signed(await clubText("vulnerable", cookie)).tier, "Gold");
  for (const mode of ["naive", "fixed"] as const) assert.deepEqual(signed(await clubText(mode, cookie)), { tier: "Silver", points: "4 120" }, mode);
});

test("malformed input is refused, never a 500, in every mode", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const staff = await signIn(mode, STAFF);
    // Fixed answers staff; the others need a signature, so their refusals come first (403). Both are 4xx.
    for (const body of ["", "not json", "[]", "null", '{"member":1,"points":5}', '{"member":"anna.berg","points":-5}', '{"member":"anna.berg","points":1.5}', '{"member":"anna.berg","points":1000001}', '{"member":"nobody","points":5}', "x".repeat(20_000)]) {
      const r = await post(mode, staff, body, { "x-nordvik-signature": "z".repeat(200) });
      assert.ok(r.status >= 400 && r.status < 500, `${mode}: ${body.slice(0, 30)} → ${r.status}`);
      assert.doesNotMatch(r.text, /at |node_modules|Error:/, `${mode}: no stack in ${r.text.slice(0, 80)}`);
    }
    const form = await fetch(`${base(mode)}/api/club/points`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", cookie: staff }, body: "member=anna.berg&points=5" });
    assert.ok(form.status >= 400 && form.status < 500, `${mode}: form body → ${form.status}`);
  }
  assert.equal((await getPage(`${base("fixed")}/club`)).status, 303);
});
