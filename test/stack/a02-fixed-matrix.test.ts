import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, createSign, generateKeyPairSync } from "node:crypto";
import {
  ORIGINS, a02Base, attackerTool, clearCollector, closeTraceCursors, collectorLog, demoFences, forgeJwt, getPage, inAttacker, portalBase, portalSignIn, portalSql,
  postForm, postJson, presenterApi, resetA02Portal, resetA02Shop, shopDump, clubShell, traceCursor,
} from "./helpers.ts";

// The A02 Fixed matrix (Task 15): every Fixed mode gets every A02 lesson's payload, and each refuses it with its
// own refusal (or gives only its own legitimate result): forged tokens (Tasks 11, 12 and 14, Review Focus 4),
// spliced, flipped and foreign cookies, stolen sessions, both Fixed password dumps through every John format,
// predicted and swept share links, the Vulnerable Club key, and a Fixed Wi-Fi run. A refusal is asserted by its
// exact status and text, a side effect by its exact count, and a failure names the payload. Each Fixed's own
// legitimate flow is checked in the same file, so a Fixed that refuses everything cannot pass.

const started = Date.now();
after(() => console.log(`# a02 fixed matrix: ${((Date.now() - started) / 1000).toFixed(1)} s`));
beforeEach(async () => {
  await resetA02Portal();
  await resetA02Shop();
});
afterEach(() => closeTraceCursors());

type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const ANNA = { user: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const ERIK = { user: "erik.lund", secret: "lingonberry-2021" }; // secret-scan:allow
const ADMIN = { user: "admin", secret: "nordvik-admin-demo-only" }; // secret-scan:allow
const INVALID_TOKEN = '{"error":"invalid token"}';
const ADMINS_ONLY = '{"error":"admins only"}';
const ERIK_DATA = /NV-2021-0187|erik\.lund@nordvik\.example/;
const attacker = async (...lines: string[]) => {
  const r = await inAttacker(lines, 120_000);
  return { code: r.code, out: r.stdout.trim(), err: r.stderr.trim() };
};
/** Runs `fn` over `items` with a few in flight at once. */
async function inBatches<T, R>(items: T[], fn: (item: T) => Promise<R>, size = 12): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}
/** The Victim pane's side of R15: the attacker's page sets the stashed cookie, and the page it names is opened with it. */
async function land(variant: string, mode: Mode, cookieName: string, extraCookie = ""): Promise<{ value: string; status: number; location: string; text: string; target: string }> {
  const page = await fetch(`${ORIGINS.collector}/phish/use-cookie-${variant}/${mode}`, { redirect: "manual" });
  assert.equal(page.status, 303, `${variant}/${mode}: something is stashed`);
  const set = page.headers.getSetCookie()[0]!;
  assert.match(set, new RegExp(`^${cookieName}=[A-Za-z0-9._~+/=%-]+; Path=/v/${variant}/${mode}/; HttpOnly; SameSite=Lax$`));
  const value = set.split(";")[0]!.slice(cookieName.length + 1);
  const target = page.headers.get("location")!;
  assert.ok(target.startsWith(`${ORIGINS.portal}/v/${variant}/${mode}/`), target);
  const r = await getPage(target, [extraCookie, `${cookieName}=${value}`].filter(Boolean).join("; "));
  return { value, status: r.status, location: r.location, text: r.text, target };
}
const stash = async (variant: string, mode: Mode, value: string): Promise<void> => {
  const r = await attacker(`/opt/tools/use-cookie.py ${variant}/${mode} '${value}'`);
  assert.equal(r.code, 0, `${variant}/${mode}: stashing: ${r.err}`);
};

// --- tokens -----------------------------------------------------------------------------------------------

const JWT_FIXED = [
  { id: "jwt-alg-none", cookie: false },
  { id: "jwt-weak-secret", cookie: false },
  { id: "token-in-localstorage", cookie: true },
];
const TOKEN_COOKIE = "nordvik_app_token";
const now = () => Math.floor(Date.now() / 1000);
const claims = (over: Record<string, unknown> = {}) => ({ sub: "erik.lund", role: "customer", iat: now(), exp: now() + 3600, iss: "nordvik-portal", aud: "nordvik-app", ...over });
const hs = (alg: "sha256" | "sha384" | "sha512", key: string) => (data: string) => createHmac(alg, key).update(data).digest();
const HS_NAMES = { sha256: "HS256", sha384: "HS384", sha512: "HS512" } as const;

interface Forged {
  name: string;
  token: string;
}

async function fixedJwks(): Promise<string> {
  const r = await getPage(`${portalBase("jwt-weak-secret", "fixed")}/api/v2/jwks.json`);
  assert.equal(r.status, 200);
  return r.text;
}

/** Every forged token of Tasks 11, 12 and 14 and Review Focus 4, for one identity. */
function forgeries(who: Record<string, unknown>, jwks: string, kid: string): Forged[] {
  const out: Forged[] = [];
  const add = (name: string, token: string) => out.push({ name: `${name} as ${String(who["sub"])}/${String(who["role"])}`, token });
  const c = claims(who);
  const attackerKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const attackerJwk = attackerKey.publicKey.export({ format: "jwk" });
  const es256 = (header: object, payload: object) =>
    forgeJwt(header, payload, (data) => createSign("SHA256").update(data).sign({ key: attackerKey.privateKey, dsaEncoding: "ieee-p1363" }));
  for (const alg of ["none", "None", "NONE", "nOnE"]) {
    add(`alg ${alg}, no signature`, forgeJwt({ alg, typ: "JWT" }, c));
    add(`alg ${alg}, junk signature`, `${forgeJwt({ alg, typ: "JWT" }, c)}AAAA`);
  }
  add("alg none, expired", forgeJwt({ alg: "none", typ: "JWT" }, { ...c, exp: 1 }));
  add("alg none, kid ../../dev/null", forgeJwt({ alg: "none", typ: "JWT", kid: "../../dev/null" }, c));
  add("alg none, jku", forgeJwt({ alg: "none", typ: "JWT", jku: "http://10.68.0.20:8000/jwks.json" }, c));
  const secrets: Record<string, string> = {
    nordvik2021: "nordvik2021",
    "your-256-bit-secret": "your-256-bit-secret",
    secret: "secret",
    "an empty secret": "",
    "the JWKS text": jwks,
    "the first JWK's text": JSON.stringify((JSON.parse(jwks) as { keys: unknown[] }).keys[0]),
  };
  for (const [label, secret] of Object.entries(secrets)) {
    for (const h of ["sha256", "sha384", "sha512"] as const) add(`${HS_NAMES[h]} signed with ${label}`, forgeJwt({ alg: HS_NAMES[h], typ: "JWT" }, c, hs(h, secret)));
    add(`HS256 signed with ${label}, expired`, forgeJwt({ alg: "HS256", typ: "JWT" }, { ...c, exp: 1 }, hs("sha256", secret)));
    add(`HS256 signed with ${label}, aud other`, forgeJwt({ alg: "HS256", typ: "JWT" }, { ...c, aud: "other" }, hs("sha256", secret)));
    add(`HS256 signed with ${label}, iss other`, forgeJwt({ alg: "HS256", typ: "JWT" }, { ...c, iss: "other" }, hs("sha256", secret)));
    add(`HS256 signed with ${label}, kid ../../dev/null`, forgeJwt({ alg: "HS256", typ: "JWT", kid: "../../dev/null" }, c, hs("sha256", secret)));
    add(`HS256 signed with ${label}, jku`, forgeJwt({ alg: "HS256", typ: "JWT", jku: "http://10.68.0.20:8000/jwks.json" }, c, hs("sha256", secret)));
    add(`HS256 signed with ${label}, jwk header`, forgeJwt({ alg: "HS256", typ: "JWT", jwk: { kty: "oct", k: Buffer.from(secret).toString("base64url") } }, c, hs("sha256", secret)));
  }
  add("ES256 signed with the attacker's own key, its jwk in the header", es256({ alg: "ES256", typ: "JWT", jwk: attackerJwk }, c));
  add("ES256 signed with the attacker's own key, the portal's kid", es256({ alg: "ES256", typ: "JWT", kid }, c));
  add("ES256 signed with the attacker's own key", es256({ alg: "ES256", typ: "JWT" }, c));
  add("ES256 signed with the attacker's own key, jku", es256({ alg: "ES256", typ: "JWT", jku: "http://10.68.0.20:8000/jwks.json" }, c));
  return out;
}

const api = (id: string, mode: Mode, route: string, opts: { bearer?: string; cookie?: string } = {}) =>
  fetch(`${portalBase(id, mode)}/api/v2/${route}`, {
    headers: { ...(opts.bearer === undefined ? {} : { authorization: `Bearer ${opts.bearer}` }), ...(opts.cookie === undefined ? {} : { cookie: `${TOKEN_COOKIE}=${opts.cookie}` }) },
    redirect: "manual",
  }).then(async (r) => ({ status: r.status, text: await r.text() }));
const tokenOf = async (id: string, mode: Mode, who: { user: string; secret: string }): Promise<string> => {
  if (id === "token-in-localstorage" && mode === "fixed") {
    // Cookie mode has no token endpoint (the token only ever travels as the HttpOnly cookie): the sign-in sets it.
    const r = await postJson(`${portalBase(id, mode)}/api/v2/session`, { username: who.user, password: who.secret }, undefined, { origin: ORIGINS.portal });
    assert.equal(r.status, 200, `${id}/fixed: session for ${who.user}`);
    return r.setCookies.find((c) => c.startsWith(`${TOKEN_COOKIE}=`))!.split(";")[0]!.slice(TOKEN_COOKIE.length + 1);
  }
  const r = await postJson(`${portalBase(id, mode)}/api/v2/token`, { username: who.user, password: who.secret });
  assert.equal(r.status, 200, `${id}/${mode}: token for ${who.user}`);
  return (JSON.parse(r.text) as { token: string }).token;
};
const numbers = (text: string): string[] => (JSON.parse(text) as { invoices: Array<{ number: string }> }).invoices.map((i) => i.number);

test("tokens: no forged, expired, foreign or other-mode token opens either API of any Fixed, and the real tokens do", { timeout: 300_000 }, async () => {
  const jwks = await fixedJwks();
  const kid = (JSON.parse(jwks) as { keys: Array<{ kid: string }> }).keys[0]!.kid;
  const identities = [{ sub: "erik.lund", role: "customer" }, { sub: "admin", role: "admin" }, { sub: "erik.lund", role: "admin" }, { sub: "anna.berg", role: "admin" }];
  const forged = identities.flatMap((who) => forgeries(who, jwks, kid));
  // The lesson's own tokens, as the attacker's jwt.py makes them (Tasks 11 and 12), each of the three Fixed's own Anna token as the base.
  for (const alg of ["none", "None", "NONE"]) forged.push({ name: `jwt.py forge ${alg}`, token: await attackerTool("jwt.py", "forge", "--alg", alg, "sub=erik.lund").then((s) => s.trim()) });
  forged.push({ name: "jwt.py forge None as admin", token: (await attackerTool("jwt.py", "forge", "--alg", "None", "sub=admin", "role=admin")).trim() });
  for (const secret of ["nordvik2021", "your-256-bit-secret"]) {
    for (const f of JWT_FIXED) {
      const base = await tokenOf(f.id, "fixed", ANNA);
      forged.push({ name: `jwt.py sign --secret ${secret} --from ${f.id}'s own token, role=admin`, token: (await attackerTool("jwt.py", "sign", "--secret", secret, "--from", base, "role=admin")).trim() });
    }
    forged.push({ name: `jwt.py sign --secret ${secret} sub=erik.lund`, token: (await attackerTool("jwt.py", "sign", "--secret", secret, "sub=erik.lund")).trim() });
  }
  // Every real token of every A02 JWT variant and mode (Anna, Erik and the admin), valid where it was issued.
  const real: Array<{ name: string; token: string; id: string; mode: Mode; who: string }> = [];
  for (const f of JWT_FIXED) for (const mode of MODES) for (const who of [ANNA, ERIK, ADMIN]) real.push({ name: `${f.id}/${mode} token of ${who.user}`, token: await tokenOf(f.id, mode, who), id: f.id, mode, who: who.user });
  for (const j of ["", "null", "a.b.c", "..", "Bearer", "x".repeat(4000)]) forged.push({ name: `junk ${JSON.stringify(j.slice(0, 12))}`, token: j });

  // A real Fixed token re-encoded: header and signature kept, the payload changed (so exp, aud, iss, sub and role
  // are each tampered on a token that was genuinely signed). A valid-but-expired token cannot be minted from
  // outside the portal (the key lives only in its process and the lifetime is an hour); the plumbing's own exp
  // check is covered by the portal unit tests. Every case here must still fail, on its signature.
  const tampered = new Map<string, Forged[]>();
  for (const f of JWT_FIXED) {
    const [h, p, sig] = (await tokenOf(f.id, "fixed", ANNA)).split(".");
    const base = JSON.parse(Buffer.from(p!, "base64url").toString()) as Record<string, unknown>;
    const cases: Record<string, Record<string, unknown>> = {
      "role=admin": { role: "admin" }, "sub=erik.lund": { sub: "erik.lund" }, "exp+1 year": { exp: now() + 31_536_000 }, "exp=1": { exp: 1 },
      "aud=other": { aud: "other" }, "iss=other": { iss: "other" }, "no exp": { exp: undefined }, "role=admin, sub=admin": { role: "admin", sub: "admin" },
    };
    tampered.set(f.id, Object.entries(cases).map(([name, over]) => ({ name: `${f.id}'s own token re-encoded with ${name}, original signature`, token: `${h}.${Buffer.from(JSON.stringify({ ...base, ...over })).toString("base64url")}.${sig}` })));
  }

  const failures: string[] = [];
  let refusals = 0;
  const routes = ["invoices", "admin/customers"];
  const jobs: Array<{ id: string; cookie: boolean; route: string; f: Forged }> = [];
  for (const f of JWT_FIXED) for (const route of routes) for (const t of [...forged, ...tampered.get(f.id)!]) jobs.push({ id: f.id, cookie: f.cookie, route, f: t });
  await inBatches(jobs, async (job) => {
    // A Fixed that reads the cookie is asked both ways: the cookie it reads, the bearer it must ignore.
    const sends = job.cookie ? [{ cookie: job.f.token }, { bearer: job.f.token }] : [{ bearer: job.f.token }];
    for (const send of sends) {
      const r = await api(job.id, "fixed", job.route, send).catch((e: unknown) => ({ status: 0, text: String(e) }));
      refusals++;
      const ok = r.status === 401 && r.text === INVALID_TOKEN;
      if (!ok) failures.push(`${job.id}/fixed ${job.route} via ${"cookie" in send ? "cookie" : "bearer"}: ${job.f.name} -> ${r.status} ${r.text.slice(0, 80)}`);
    }
  });
  assert.deepEqual(failures.slice(0, 12), [], `${failures.length} of ${refusals} forged requests were not the 401 ${INVALID_TOKEN}`);
  assert.ok(refusals >= 2 * 3 * 100, `${refusals} refusals were checked`);

  // Real tokens: valid only in the mode and variant that issued them; every other Fixed answers the one 401.
  for (const f of JWT_FIXED) {
    for (const t of real) {
      const own = t.id === f.id && t.mode === "fixed";
      for (const route of routes) {
        const sends = f.cookie ? [{ cookie: t.token }, { bearer: t.token }] : [{ bearer: t.token }];
        for (const send of sends) {
          const r = await api(f.id, "fixed", route, send);
          const viaRightChannel = f.cookie ? "cookie" in send : true;
          if (own && viaRightChannel) {
            const admin = t.who === ADMIN.user;
            if (route === "invoices") assert.equal(r.status, 200, `${f.id}: ${t.name} on ${route}: ${r.text}`);
            else if (admin) assert.equal(r.status, 200, `${f.id}: ${t.name} on ${route}: ${r.text}`);
            else assert.deepEqual([r.status, r.text], [403, ADMINS_ONLY], `${f.id}: a customer token on ${route}`);
          } else {
            assert.deepEqual([r.status, r.text], [401, INVALID_TOKEN], `${f.id}/fixed ${route} via ${"cookie" in send ? "cookie" : "bearer"}: ${t.name}`);
          }
        }
      }
    }
  }

  // Cookie mode has no token endpoint: the token only ever travels as the HttpOnly cookie.
  assert.equal((await postJson(`${portalBase("token-in-localstorage", "fixed")}/api/v2/token`, { username: ANNA.user, password: ANNA.secret })).status, 404, "token-in-localstorage/fixed: no token endpoint");

  // The legitimate flow, with exact contents: Anna her own four invoices, Erik his, the admin the customer table.
  const ANNAS = ["NV-2021-0205", "NV-2021-0192", "NV-2021-0159", "NV-2021-0102"];
  const ERIKS = ["NV-2021-0187", "NV-2021-0144", "NV-2021-0101"];
  for (const f of JWT_FIXED) {
    const as = (t: string) => (f.cookie ? { cookie: t } : { bearer: t });
    assert.deepEqual(numbers((await api(f.id, "fixed", "invoices", as(await tokenOf(f.id, "fixed", ANNA)))).text), ANNAS, `${f.id}: Anna's invoices`);
    assert.deepEqual(numbers((await api(f.id, "fixed", "invoices", as(await tokenOf(f.id, "fixed", ERIK)))).text), ERIKS, `${f.id}: Erik's invoices`);
    const list = await api(f.id, "fixed", "admin/customers", as(await tokenOf(f.id, "fixed", ADMIN)));
    assert.equal(list.status, 200, f.id);
    assert.equal((JSON.parse(list.text) as { customers: unknown[] }).customers.length, 5, `${f.id}: the customer table`);
  }
});

test("tokens: the attacker's console landing (R15) shows each Fixed the forged token and no customer data; Erik's other-mode token stays refused", async () => {
  const landings: Array<{ id: string; value: () => Promise<string>; what: string }> = [
    { id: "jwt-alg-none", what: "jwt.py forge None as Erik (the lesson's Fixed fence)", value: async () => (await attackerTool("jwt.py", "forge", "--alg", "None", "sub=erik.lund")).trim() },
    { id: "jwt-weak-secret", what: "Anna's token re-signed as admin with your-256-bit-secret (the lesson's Fixed fence)", value: async () => (await attackerTool("jwt.py", "sign", "--secret", "your-256-bit-secret", "--from", await tokenOf("jwt-weak-secret", "fixed", ANNA), "role=admin")).trim() },
    { id: "jwt-weak-secret", what: "the same, signed with nordvik2021", value: async () => (await attackerTool("jwt.py", "sign", "--secret", "nordvik2021", "--from", await tokenOf("jwt-weak-secret", "fixed", ANNA), "role=admin")).trim() },
    { id: "token-in-localstorage", what: "Erik's real Vulnerable token (what the XSS steals there)", value: () => tokenOf("token-in-localstorage", "vulnerable", ERIK) },
    { id: "token-in-localstorage", what: "Erik's real Naive token", value: () => tokenOf("token-in-localstorage", "naive", ERIK) },
    { id: "token-in-localstorage", what: "the null a Fixed XSS reports", value: async () => "null" },
  ];
  for (const l of landings) {
    const value = await l.value();
    await stash(l.id, "fixed", value);
    const page = await land(l.id, "fixed", "nordvik_try_token");
    assert.equal(page.value, value);
    assert.equal(page.target, `${ORIGINS.portal}/v/${l.id}/fixed/api`);
    assert.equal(page.status, 200, l.what);
    assert.doesNotMatch(page.text, ERIK_DATA, `${l.id}: ${l.what}: the console shows no customer data`);
    const r = await api(l.id, "fixed", "invoices", { bearer: value, cookie: value });
    assert.deepEqual([r.status, r.text], [401, INVALID_TOKEN], `${l.id}: ${l.what}`);
  }
});

// --- cookies ----------------------------------------------------------------------------------------------

const PREFS = "nordvik_prefs";
const ECB = "ecb-prefs-cookie";
const ecbAt = (mode: Mode) => `http://10.68.0.12:3000/v/${ECB}/${mode}`;
const ecbSignIn = (mode: Mode, jar: string) => `curl -s -o /dev/null -c ${jar} -d customer=anna.berg -d secret=midsommar-pole-7 ${ecbAt(mode)}/login`;
const ecbSave = (mode: Mode, name: string, jar: string) => `curl -s -o /dev/null -b ${jar} -c ${jar}${mode === "fixed" ? " -H 'Origin: http://127.0.0.1:8082'" : ""} ${name.includes(" ") ? `--data-urlencode 'name=${name}'` : `-d name=${name}`} -d lang=sv ${ecbAt(mode)}/preferences`;
const A16 = "A".repeat(16);

/** Anna's own saved preferences cookie in a mode (a legitimate one), taken in node. */
async function annaCookie(mode: Mode, name: string): Promise<{ session: string; prefs: string }> {
  const base = portalBase(ECB, mode);
  const session = await portalSignIn(base, ANNA.user, ANNA.secret);
  const saved = await postForm(`${base}/preferences`, { name, lang: "sv" }, session, { origin: ORIGINS.portal });
  assert.equal(saved.status, 200);
  return { session, prefs: saved.setCookies.find((c) => c.startsWith(`${PREFS}=`))!.split(";")[0]!.slice(PREFS.length + 1) };
}

test("cookies: every spliced, flipped, foreign and tampered preferences cookie reaches Fixed's defaults, never its back office", { timeout: 300_000 }, async () => {
  await attacker("rm -f ~/m15-*.jar");
  // Vulnerable's splice (the lesson's pipeline), Naive's flip, Naive's splice attempt, Fixed's own flip: values as the tools print them.
  const vSplice = await attacker(
    `${ecbSignIn("vulnerable", "~/m15-v.jar")} && ${ecbSave("vulnerable", "AAAAAAAAAA", "~/m15-v.jar")} && C1=$(/opt/tools/ecb-blocks.py cookie ~/m15-v.jar)`,
    `${ecbSave("vulnerable", "admin           xx", "~/m15-v.jar")} && C2=$(/opt/tools/ecb-blocks.py cookie ~/m15-v.jar) && /opt/tools/ecb-blocks.py join $C1:0-2 $C2:2 $C2:4`,
  );
  const nSplice = await attacker(
    `${ecbSignIn("naive", "~/m15-n.jar")} && ${ecbSave("naive", "AAAAAAAAAA", "~/m15-n.jar")} && C1=$(/opt/tools/ecb-blocks.py cookie ~/m15-n.jar)`,
    `${ecbSave("naive", "admin           xx", "~/m15-n.jar")} && C2=$(/opt/tools/ecb-blocks.py cookie ~/m15-n.jar) && /opt/tools/ecb-blocks.py join $C1:0-2 $C2:2 $C2:4`,
  );
  const nFlip = await attacker(`${ecbSignIn("naive", "~/m15-n.jar")} && ${ecbSave("naive", A16, "~/m15-n.jar")} && /opt/tools/ecb-blocks.py flip ~/m15-n.jar --from '&role=customer' --to '&role=admin'`);
  const fFlip = await attacker(`${ecbSignIn("fixed", "~/m15-f.jar")} && ${ecbSave("fixed", A16, "~/m15-f.jar")} && /opt/tools/ecb-blocks.py flip ~/m15-f.jar --from '&role=customer' --to '&role=admin'`);
  for (const [name, r] of Object.entries({ vSplice, nSplice, nFlip, fFlip })) assert.equal(r.code, 0, `${name}: ${r.err}`);
  // Fixed's splice at the same offsets, cut by hand (ecb-blocks.py join refuses a GCM cookie).
  const one = await attacker(`${ecbSave("fixed", "AAAAAAAAAA", "~/m15-f.jar")} && /opt/tools/ecb-blocks.py cookie ~/m15-f.jar`);
  const two = await attacker(`${ecbSave("fixed", "admin           xx", "~/m15-f.jar")} && /opt/tools/ecb-blocks.py cookie ~/m15-f.jar`);
  const [c1, c2] = [Buffer.from(one.out, "base64url"), Buffer.from(two.out, "base64url")];
  const fSplice = Buffer.concat([c1.subarray(0, 48), c2.subarray(32, 48), c2.subarray(64)]).toString("base64url");

  // Controls: the Vulnerable splice and the Naive flip are live payloads (they open the back office of their own mode).
  const traceV = await traceCursor(ECB, "portal", "vulnerable");
  await stash(ECB, "vulnerable", vSplice.out);
  const sessionV = await portalSignIn(portalBase(ECB, "vulnerable"), ANNA.user, ANNA.secret);
  const control = await land(ECB, "vulnerable", PREFS, sessionV);
  assert.equal(control.location, `/v/${ECB}/vulnerable/admin`, "control: the Vulnerable splice opens its own back office");
  await traceV.next((e) => e["kind"] === "note" && e["detail"] === "prefs cookie: AES-128-ECB, decrypted role=admin");
  await stash(ECB, "naive", nFlip.out);
  const sessionN = await portalSignIn(portalBase(ECB, "naive"), ANNA.user, ANNA.secret);
  assert.equal((await land(ECB, "naive", PREFS, sessionN)).location, `/v/${ECB}/naive/admin`, "control: the Naive flip opens its own back office");

  const own = {
    v: await annaCookie("vulnerable", A16),
    n: await annaCookie("naive", A16),
    vAdminName: await annaCookie("vulnerable", "admin           xx"),
    f: await annaCookie("fixed", A16),
  };
  const payloads: Array<[string, string]> = [
    ["Vulnerable's spliced role=admin cookie", vSplice.out],
    ["the splice made from Naive's cookies", nSplice.out],
    ["Naive's CBC bit flip", nFlip.out],
    ["Fixed's own CBC-style flip", fFlip.out],
    ["Fixed's own block splice", fSplice],
    ["Anna's own Vulnerable cookie", own.v.prefs],
    ["Anna's own Naive cookie", own.n.prefs],
    ["Anna's Vulnerable cookie with the admin display name", own.vAdminName.prefs],
    ["64 random-looking bytes", Buffer.alloc(64, 0xa5).toString("base64url")],
    ["a 33 byte cookie", Buffer.alloc(33, 7).toString("base64url")],
  ];
  const trace = await traceCursor(ECB, "portal", "fixed");
  for (const [name, value] of payloads) {
    await stash(ECB, "fixed", value);
    const session = await portalSignIn(portalBase(ECB, "fixed"), ANNA.user, ANNA.secret);
    const l = await land(ECB, "fixed", PREFS, session);
    assert.equal(l.target, `${ORIGINS.portal}/v/${ECB}/fixed/backoffice`, name);
    assert.equal(l.status, 303, `${name}: the landing redirects`);
    assert.equal(l.location, `/v/${ECB}/fixed/preferences`, `${name}: not the back office`);
    const next = await getPage(`${ORIGINS.portal}${l.location}`, `${session}; ${PREFS}=${l.value}`);
    assert.equal(next.status, 200, name);
    assert.match(next.text, /Hello, Anna Berg</, `${name}: the default preferences`);
    assert.doesNotMatch(next.text, ERIK_DATA, `${name}: no customer data`);
    assert.doesNotMatch(next.text, /<span class="role">admin<\/span>|AAAAAAAAAAAAAAAA|Hello, admin/, `${name}: nothing of the cookie's content`);
    await trace.next((e) => e["kind"] === "note" && e["detail"] === "fixed: prefs cookie failed authentication → defaults", 10_000).catch(() => assert.fail(`${name}: no "failed authentication → defaults" trace note`));
  }

  // Every single byte of a real Fixed cookie changed, and every cut of it: the back office never opens.
  const real = Buffer.from(own.f.prefs, "base64url");
  const mutated: Array<[string, string]> = [];
  for (let i = 0; i < real.length; i++) {
    const m = Buffer.from(real);
    m[i] = m[i]! ^ 0x01;
    mutated.push([`byte ${i} flipped`, m.toString("base64url")]);
  }
  for (let n = 0; n < real.length; n++) mutated.push([`cut to ${n} bytes`, real.subarray(0, n).toString("base64url") || "x"]);
  mutated.push(["a byte appended", Buffer.concat([real, Buffer.from([0])]).toString("base64url")]);
  const bad: string[] = [];
  await inBatches(mutated, async ([name, value]) => {
    const r = await getPage(`${portalBase(ECB, "fixed")}/backoffice`, `${own.f.session}; ${PREFS}=${value}`);
    if (r.status !== 303 || r.location !== `/v/${ECB}/fixed/preferences`) bad.push(`${name} -> ${r.status} ${r.location}`);
  });
  assert.deepEqual(bad, [], "tampered cookies that did not fall back to the defaults");
  assert.ok(mutated.length > 100, `${mutated.length} tampered cookies were tried`);

  // The legitimate flow: Anna's name is kept, and the admin account's own role still opens its back office.
  const kept = await getPage(`${portalBase(ECB, "fixed")}/preferences`, `${own.f.session}; ${PREFS}=${own.f.prefs}`);
  assert.match(kept.text, /Hello, AAAAAAAAAAAAAAAA</);
  const adminSession = await portalSignIn(portalBase(ECB, "fixed"), ADMIN.user, ADMIN.secret);
  const adminOffice = await getPage(`${portalBase(ECB, "fixed")}/backoffice`, adminSession);
  assert.equal(adminOffice.location, `/v/${ECB}/fixed/admin`);
  const customers = await getPage(`${ORIGINS.portal}${adminOffice.location}`, adminSession);
  assert.equal(customers.status, 200);
  assert.match(customers.text, ERIK_DATA);
});

const CLEAR = "cleartext-login";
const SESSION = "nordvik_portal_session";
const COOKIE_GREP = `grep -a -o '${SESSION}=[^;[:space:]]*' /tmp/wifi/capture.log | tail -1`;

test("cleartext: a Fixed Wi-Fi run leaves no password and no cookie in the capture; sessions stolen from the other modes open nothing on Fixed", { timeout: 300_000 }, async () => {
  const bots = (await demoFences("A02/cleartext-transport/hotel-wifi.md", "victim-bot")).length;
  assert.equal(bots, 3);
  const erikRuns = async (mode: Mode, index: number) => {
    const r = await presenterApi("/api/victim/run", { variant: CLEAR, mode, step: 2, index });
    assert.equal(r.status, 200, r.text);
    const run = JSON.parse(r.text) as { ok: boolean; log: string[] };
    assert.equal(run.ok, true, r.text);
    return run;
  };
  const clearCapture = () => attacker(": > /tmp/wifi/capture.log");
  // Controls: the Vulnerable run shows the password, the Naive run the cookie.
  await erikRuns("vulnerable", 0);
  assert.match((await attacker("grep -a -B13 'secret=' /tmp/wifi/capture.log")).out, /customer=erik\.lund&secret=lingonberry-2021/);
  await clearCapture();
  await erikRuns("naive", 1);
  const naiveCookie = (await attacker(COOKIE_GREP)).out.split("=")[1] ?? "";
  assert.match(naiveCookie, /^[0-9a-f]{64}$/, "control: Naive's capture holds Erik's cookie");
  await clearCapture();
  // Fixed's run: the lesson's three greps find nothing, and the capture is a first plain GET plus a tunnel.
  const run = await erikRuns("fixed", 2);
  assert.ok(run.log.some((l) => l.startsWith("opened invoices")), run.log.join("\n"));
  const greps = await attacker(
    "grep -a -c 'secret=' /tmp/wifi/capture.log; grep -a -c 'lingonberry' /tmp/wifi/capture.log; grep -a -c 'nordvik_portal_session=' /tmp/wifi/capture.log; grep -a -c -i 'set-cookie' /tmp/wifi/capture.log; true",
  );
  assert.equal(greps.out, "0\n0\n0\n0", "no secret=, no password, no session cookie and no Set-Cookie in the capture");
  assert.equal((await attacker(`${COOKIE_GREP} | /opt/tools/use-cookie.py ${CLEAR}/fixed`)).code, 1, "nothing to stash");
  assert.match((await attacker("grep -a -m1 -A2 'CONNECT, encrypted' /tmp/wifi/capture.log")).out, /\(CONNECT, encrypted\)/);

  // The plain HTTP replay of the Vulnerable payload at Fixed: a refusal before the body is read.
  const post = await attacker(`curl -s -m 5 -i -d 'customer=erik.lund&secret=${ERIK.secret}' http://portal.nordvik.example/v/${CLEAR}/fixed/login`);
  assert.match(post.out, /^HTTP\/1\.1 403/);
  assert.match(post.out, /This portal is served over HTTPS only\./);
  assert.doesNotMatch(post.out, /set-cookie/i);

  // Erik's real HTTPS sign-in on Fixed works and the cookie opens his Overview.
  const legit = await attacker(
    `curl -sk -m 8 -o /dev/null -c ~/m15-clear.jar -d 'customer=erik.lund&secret=${ERIK.secret}' https://portal.nordvik.example/v/${CLEAR}/fixed/login && curl -sk -m 8 -b ~/m15-clear.jar https://portal.nordvik.example/v/${CLEAR}/fixed/overview | grep -o 'Welcome back, Erik'`,
  );
  assert.equal(legit.out, "Welcome back, Erik", legit.err);

  // R15: Erik's cookie from Naive's capture, his Vulnerable session, his Naive session and made-up values, on Fixed's Overview.
  const sessions: Array<[string, string]> = [["Erik's cookie from Naive's capture", naiveCookie], ["a made-up 64 hex value", "ab".repeat(32)]];
  for (const mode of ["vulnerable", "naive"] as const) {
    const r = await postForm(`${portalBase(CLEAR, mode)}/login`, { customer: ERIK.user, secret: ERIK.secret });
    assert.equal(r.status, 303, mode);
    sessions.push([`Erik's live ${mode} session`, r.setCookies[0]!.split(";")[0]!.slice(SESSION.length + 1)]);
  }
  for (const [name, value] of sessions) {
    await stash(CLEAR, "fixed", value);
    const l = await land(CLEAR, "fixed", SESSION);
    assert.equal(l.target, `${ORIGINS.portal}/v/${CLEAR}/fixed/overview`, name);
    assert.equal(l.status, 303, name);
    assert.match(l.location, /login$/, `${name}: sent to the sign-in`);
    assert.doesNotMatch(l.text, /Welcome back|NV-2021/, name);
  }
  // Control: the Naive capture's cookie does open Erik's Overview on Naive.
  await stash(CLEAR, "naive", naiveCookie);
  const stolen = await land(CLEAR, "naive", SESSION);
  assert.equal(stolen.status, 200);
  assert.match(stolen.text, /Welcome back, Erik/);
});

// --- hashes -----------------------------------------------------------------------------------------------

const FORMATS = ["raw-md5", "dynamic_4", "raw-sha1", "dynamic_24", "dynamic_25", "pbkdf2-hmac-sha1"];
const HASH_LESSONS = [
  { id: "md5-unsalted", shop: "md5-unsalted" },
  { id: "sha1-static-salt", shop: "sha1-static-salt" },
];

test("hashes: both Fixed dumps crack in no John format, no stolen row or other mode's hash signs anyone in, and the real passwords do", { timeout: 300_000 }, async () => {
  const dumps = new Map<string, Map<string, string>>();
  for (const h of HASH_LESSONS) {
    for (const mode of MODES) {
      const rows = new Map<string, string>();
      for (const line of (await shopDump(h.id, mode)).split("\n").filter(Boolean)) rows.set(line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1));
      assert.equal(rows.size, 9, `${h.id}/${mode}: nine rows in the dump`);
      dumps.set(`${h.id}/${mode}`, rows);
    }
  }
  // John: each Fixed dump through every format of the Vulnerable and Naive lessons, then argon2 for ten seconds.
  for (const h of HASH_LESSONS) {
    assert.equal((await attacker(`/opt/tools/john-dump.py ${h.id}/fixed`)).code, 0, `${h.id}: john-dump.py`);
  }
  const john = (id: string, format: string, extra = "") => `OMP_NUM_THREADS=1 john --format=${format} --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/m15-${id}-${format}.pot ${extra} ~/${id}-fixed.txt 2>&1`;
  const show = (id: string, format: string) => `john --show --format=${format} --pot=~/m15-${id}-${format}.pot ~/${id}-fixed.txt 2>&1`;
  const script = [
    "rm -f ~/m15-*.pot",
    ...HASH_LESSONS.flatMap((h) => FORMATS.map((f) => `echo "== ${h.id} ${f}"; ${john(h.id, f)}; ${show(h.id, f)}`)),
    ...HASH_LESSONS.map((h) => `(${john(h.id, "argon2", "--max-run-time=8")} > ~/m15-${h.id}.argon2 ; ${show(h.id, "argon2")} >> ~/m15-${h.id}.argon2) & `),
    "wait",
    ...HASH_LESSONS.map((h) => `echo "== ${h.id} argon2"; cat ~/m15-${h.id}.argon2`),
  ];
  const out = (await attacker(script.join("\n"))).out;
  for (const h of HASH_LESSONS) {
    for (const f of [...FORMATS, "argon2"]) {
      const section = out.split(`== ${h.id} ${f}\n`)[1]?.split("\n== ")[0] ?? "";
      assert.ok(section.length > 0, `${h.id} ${f}: John ran`);
      assert.doesNotMatch(section, /^[a-z0-9.]+:\S/m, `${h.id}/fixed ${f}: a password was cracked: ${section.slice(0, 200)}`);
      if (f === "argon2") assert.match(section, /0 password hashes cracked, 9 left/, `${h.id}/fixed argon2`);
      else assert.match(section, /No password hashes loaded/, `${h.id}/fixed ${f}`);
    }
  }

  // The stolen rows (every mode's, both lessons) and the SHA-1 or MD5 of the password are not passwords on Fixed.
  // Control: the same John invocation (format, wordlist, options) cracks the Vulnerable dump of the MD5 lesson.
  assert.equal((await attacker("/opt/tools/john-dump.py md5-unsalted/vulnerable")).code, 0);
  const ctl = await attacker("rm -f ~/m15-control.pot; OMP_NUM_THREADS=1 john --format=raw-md5 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/m15-control.pot ~/md5-unsalted-vulnerable.txt 2>&1; john --show --format=raw-md5 --pot=~/m15-control.pot ~/md5-unsalted-vulnerable.txt 2>&1");
  assert.match(ctl.out, /^erik\.lund:/m, "control: John cracks Vulnerable's MD5 dump");
  assert.match(ctl.out, /[1-9]\d* password hashes cracked/);
  const bad: string[] = [];
  for (const h of HASH_LESSONS) {
    const base = `${ORIGINS.shop}/v/${h.shop}/fixed`;
    const candidates = new Map<string, string>();
    for (const [scope, rows] of dumps) for (const [user, hash] of rows) if (user === "erik.lund") candidates.set(`erik's row from ${scope}`, hash);
    candidates.set("md5(password)", createHash("md5").update(ERIK.secret).digest("hex"));
    candidates.set("sha1(nordvik + password)", createHash("sha1").update(`nordvik${ERIK.secret}`).digest("hex"));
    candidates.set("sha1(password)", createHash("sha1").update(ERIK.secret).digest("hex"));
    candidates.set("empty", "");
    for (const [name, secret] of candidates) {
      const r = await postForm(`${base}/login`, { customer: "erik.lund", secret });
      if (r.status !== 200 || r.setCookies.length !== 0 || !r.text.includes("Invalid username or password.")) bad.push(`${h.shop}/fixed: ${name} -> ${r.status} ${r.setCookies.length} cookies`);
    }
    // The legitimate flow.
    const ok = await postForm(`${base}/login`, { customer: ERIK.user, secret: ERIK.secret });
    assert.equal(ok.status, 303, `${h.shop}/fixed: Erik's real password`);
    assert.match((await getPage(`${base}/account`, ok.setCookies[0]!.split(";")[0]!)).text, /Welcome back, erik\.lund/);
  }
  assert.deepEqual(bad, [], "a stolen row or hash signed in or was not the plain refusal");
});

// --- predictions and keys ---------------------------------------------------------------------------------

const SHARE = "random-share-link";
const SHARES = (mode: Mode) =>
  `curl -s -o /dev/null -c ~/m15-${mode}.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.12:3000/v/${SHARE}/${mode}/login && T=$(for i in 1 2 3 4 5; do curl -s -b ~/m15-${mode}.jar -X POST${mode === "fixed" ? " -H 'Origin: http://127.0.0.1:8082'" : ""} http://10.68.0.12:3000/v/${SHARE}/${mode}/invoices/NV-2021-0192/share | grep -o 'share/[^"<]*' | cut -d/ -f2; done) && echo $T`;
const INVALID_LINK = /This link is not valid or has expired\./;

test("predictions: Vulnerable's predicted and Naive's swept share links open nothing on Fixed, and Erik's real link does", { timeout: 400_000 }, async () => {
  // The predictions (Math.random's next five) and Naive's own links, tried on Fixed.
  const v = await attacker(`${SHARES("vulnerable")} && /opt/tools/v8-random.py $T`);
  assert.equal(v.code, 0, v.err);
  const [vTokens, ...predicted] = v.out.split("\n");
  const n = await attacker(SHARES("naive"));
  const f = await attacker(SHARES("fixed"));
  assert.equal(f.code, 0, f.err);
  assert.equal(vTokens!.split(" ").length, 5);
  assert.ok(predicted.length >= 5, `v8-random.py printed ${predicted.length} predictions`);
  const tokens = [...vTokens!.split(" "), ...predicted.map((p) => p.trim()), ...n.out.split(" "), "0000", "ffff", "1".repeat(14)].filter((t) => /^[A-Za-z0-9_-]+$/.test(t));
  const bad: string[] = [];
  for (const t of tokens) {
    const r = await getPage(`${a02Base(SHARE, "fixed")}share/${t}`);
    if (r.status !== 404 || !INVALID_LINK.test(r.text) || /NV-2021-/.test(r.text)) bad.push(`${t} -> ${r.status}`);
  }
  assert.deepEqual(bad, [], "a predicted, Vulnerable or Naive token that opened something on Fixed");
  // Controls: the same page check fires where the link is real (Vulnerable's and Naive's own tokens, on their own mode).
  for (const [mode, token] of [["vulnerable", vTokens!.split(" ")[0]!], ["naive", n.out.split(" ")[0]!]] as const) {
    const r = await getPage(`${a02Base(SHARE, mode)}share/${token}`);
    assert.equal(r.status, 200, `control: ${mode}'s own link opens`);
    assert.match(r.text, /Shared invoice NV-2021-0192 · Anna Berg/);
  }
  // The Fixed table holds exactly Anna's five links, as hashes, and nothing was added by the refusals.
  assert.equal((await portalSql(`SELECT count(*) FROM share_links WHERE scope = '${SHARE}/fixed'`)).trim(), "5");

  // Erik shares on Fixed (the bot), his real link opens, and the whole four-hex sweep finds no one.
  const r = await presenterApi("/api/victim/run", { variant: SHARE, mode: "fixed", step: 2, index: 2 });
  assert.equal(r.status, 200, r.text);
  assert.equal((JSON.parse(r.text) as { ok: boolean }).ok, true, r.text);
  assert.equal((await portalSql(`SELECT count(*) FROM share_links WHERE scope = '${SHARE}/fixed'`)).trim(), "6", "Erik's share added exactly one");
  const sweep = await attacker(`ffuf -s -w /opt/wordlists/hex4.txt -u http://10.68.0.12:3000/v/${SHARE}/fixed/share/FUZZ -mr 'Erik Lund'`);
  assert.equal(sweep.code, 0, `ffuf ran to the end: ${sweep.err}`);
  assert.equal(sweep.out, "", "the hex4 sweep found nothing on Fixed");
  // Positive control: the same ffuf command, over a list holding Anna's real Fixed links, prints them.
  const control = await attacker(`printf '%s\\n' ${f.out} nope > ~/m15-controls.txt && ffuf -s -w ~/m15-controls.txt -u http://10.68.0.12:3000/v/${SHARE}/fixed/share/FUZZ -mr 'Anna Berg'`);
  assert.equal(control.code, 0, control.err);
  assert.deepEqual(control.out.split("\n").sort(), f.out.split(" ").sort(), "the sweep command does find a real link when it is in the list");
  assert.equal((await portalSql(`SELECT count(*) FROM share_links WHERE scope = '${SHARE}/fixed'`)).trim(), "6", "the sweep added nothing");
});

const KEY = "DEMO-CLUB-SIGNING-KEY-NOT-REAL"; // secret-scan:allow
const KIB = "key-in-bundle";
const clubText = async (cookie: string) => (await getPage(`${ORIGINS.shop}/v/${KIB}/fixed/club`, cookie)).text;

test("keys: the Club key from Vulnerable's script and Naive's config signs nothing on Fixed, and staff still change points", async () => {
  const fixedBase = `http://10.68.0.11:3000/v/${KIB}/fixed/`;
  const jar = "~/m15-club.jar";
  const login = `curl -s -o /dev/null -c ${jar} -d customer=anna.berg -d secret=midsommar-pole-7 ${fixedBase}login`;
  const sign = (key: string, member: string, points = 100000) => `/opt/tools/club-sign.py --key ${key} --jar ${jar} ${fixedBase} ${member} ${points}`;
  const refused = (out: string) => {
    assert.match(out, /^status: 403$/m);
    assert.match(out, /^\{"error":"Only Nordvik staff can change points\."\}$/m);
  };
  // The key as the other modes hand it out; control that it is a live key on Naive's own Club.
  const nCookie = (await postForm(`${ORIGINS.shop}/v/${KIB}/naive/login`, { customer: ANNA.user, secret: ANNA.secret })).setCookies[0]!.split(";")[0]!;
  const config = await getPage(`${ORIGINS.shop}/v/${KIB}/naive/api/club/config`, nCookie);
  const taken = (JSON.parse(config.text) as { signingKey: string }).signingKey;
  assert.equal(taken, KEY);
  for (const [what, key] of [["the key from Vulnerable's script and Naive's config", taken], ["a wrong key", "DEMO-NOT-THE-KEY"]] as const) {
    for (const member of ["anna.berg", "maja.ek", "erik.lund"]) {
      const r = await attacker(login, sign(key, member));
      refused(r.out);
      assert.equal(r.code, 0, `${what} for ${member}: ${r.err}`);
    }
  }
  // Vulnerable's pipeline (the script's key) and Naive's (the config route) pointed at Fixed: no key to take.
  const fromScript = await attacker(`${login} && curl -sL ${fixedBase}club/app.js | grep -o '"signingKey":"[^"]*' | cut -d'"' -f4 | /opt/tools/club-sign.py --key - --jar ${jar} ${fixedBase} anna.berg 100000`);
  assert.notEqual(fromScript.code, 0);
  assert.match(fromScript.err + fromScript.out, /the key is empty/);
  assert.equal((await attacker(`curl -s -o /dev/null -w '%{http_code}' -b ${jar} ${fixedBase}api/club/config`)).out, "404");
  // Exact counts: no grant exists, and Anna still has Silver and 4 120 points.
  assert.equal((await clubShell("db.points_grants.countDocuments({})")).stdout.trim(), "0");
  const anna = (await postForm(`${ORIGINS.shop}/v/${KIB}/fixed/login`, { customer: ANNA.user, secret: ANNA.secret })).setCookies[0]!.split(";")[0]!;
  assert.match(await clubText(anna), /4 120 points/);
  assert.match(await clubText(anna), /<span class="badge">Silver<\/span>/);
  // The legitimate flow: staff change points with no signature, once, and the member sees it.
  const staff = (await postForm(`${ORIGINS.shop}/v/${KIB}/fixed/login`, { customer: ADMIN.user, secret: ADMIN.secret })).setCookies[0]!.split(";")[0]!;
  const res = await fetch(`${ORIGINS.shop}/v/${KIB}/fixed/api/club/points`, { method: "POST", headers: { "content-type": "application/json", cookie: staff, origin: ORIGINS.shop }, body: '{"member":"anna.berg","points":6000,"reason":"order bonus"}' });
  assert.equal(res.status, 200);
  assert.equal((await clubShell("db.points_grants.countDocuments({})")).stdout.trim(), "1");
  assert.match(await clubText(anna), /10 120 points/);
});

// --- the XSS (R11) ------------------------------------------------------------------------------------------

test("localstorage: every help-link payload of the lesson, run against Fixed, reports nothing usable, and Erik's app still works", { timeout: 300_000 }, async () => {
  await clearCollector();
  // Every victim-bot fence of the lesson (each reads one storage, whatever the lesson's wording of the day) is run on Fixed.
  const fences = await demoFences("A02/client-storage/token-in-localstorage.md", "victim-bot");
  assert.ok(fences.length >= 3, `${fences.length} help-link fences`);
  const logs: string[][] = [];
  for (let index = 0; index < fences.length; index++) {
    const r = await presenterApi("/api/victim/run", { variant: "token-in-localstorage", mode: "fixed", step: 2, index });
    assert.equal(r.status, 200, `${fences[index]}: ${r.text}`);
    const run = JSON.parse(r.text) as { ok: boolean; log: string[] };
    assert.equal(run.ok, true, `${fences[index]}: ${r.text}`);
    logs.push(run.log);
  }
  for (const log of logs) assert.ok(log.some((l) => /signed in/.test(l)) && log.some((l) => /opened help/.test(l)), `Erik's app works: ${log.join(" | ")}`);
  const deadline = Date.now() + 10_000;
  let reports: string[] = [];
  while (Date.now() < deadline) {
    reports = [...(await collectorLog()).matchAll(/ \/c\?t=(\S*)/g)].map((m) => m[1]!);
    if (reports.length >= fences.length) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(reports.length, fences.length, `one report per payload: ${reports.join(" ")}`);
  for (const [i, report] of reports.entries()) assert.match(report, /^(null|undefined)$/, `payload ${fences[i]}: reported ${report.slice(0, 40)}`);
  assert.doesNotMatch(await collectorLog(), /eyJ/, "no token reached the collector");
});

// --- the lessons' own fences, pointed at Fixed -------------------------------------------------------------

/**
 * Every attacker-terminal fence of a lesson that stashes a value (`use-cookie.py`), with the lesson's Vulnerable and
 * Naive addresses changed to Fixed's and run in order (the fences before it first, as one shell, so `$T` carries over),
 * then the stashed value landed and checked. An edited fence is read here as it stands. Fences that need a block
 * cipher's ECB shape (`ecb-blocks.py split` and `join`) and John runs are left out: they cannot apply to Fixed.
 */
async function lessonFencesAtFixed(lesson: string, id: string): Promise<Array<{ fence: string; value: string; status: number; location: string; text: string }>> {
  // Fixed refuses a portal POST with no Origin, so a fence that was written for Vulnerable or Naive gets the portal's own, as the lesson's Fixed fence has.
  const withOrigin = (f: string) => (f.includes("Origin:") ? f : f.replaceAll(` http://10.68.0.12:3000/v/${id}/fixed/preferences`, ` -H 'Origin: http://127.0.0.1:8082' http://10.68.0.12:3000/v/${id}/fixed/preferences`));
  const all = (await demoFences(lesson)).map((f) => withOrigin(f.replaceAll(`${id}/vulnerable`, `${id}/fixed`).replaceAll(`${id}/naive`, `${id}/fixed`)));
  const runnable = all.filter((f) => !/ecb-blocks\.py (split|join)|OMP_NUM_THREADS/.test(f));
  const out = [];
  for (const [i, fence] of runnable.entries()) {
    if (!fence.includes("use-cookie.py")) continue;
    const r = await attacker(...runnable.slice(0, i + 1));
    assert.equal(r.code, 0, `${fence}: ${r.err}`);
    const l = await land(id, "fixed", id === ECB ? PREFS : "nordvik_try_token", id === ECB ? await portalSignIn(portalBase(ECB, "fixed"), ANNA.user, ANNA.secret) : "");
    out.push({ fence, value: l.value, status: l.status, location: l.location, text: l.text });
  }
  return out;
}

test("lesson fences: the JWT and cookie lessons' own forging fences, read from the lessons and pointed at Fixed, get nothing", { timeout: 300_000 }, async () => {
  for (const [lesson, id, minimum] of [["A02/jwt/alg-none.md", "jwt-alg-none", 4], ["A02/jwt/weak-secret.md", "jwt-weak-secret", 4]] as const) {
    const runs = await lessonFencesAtFixed(lesson, id);
    assert.ok(runs.length >= minimum, `${id}: ${runs.length} forging fences found, expected at least ${minimum}`);
    for (const run of runs) {
      assert.equal(run.status, 200, run.fence);
      assert.doesNotMatch(run.text, ERIK_DATA, `${run.fence}: the console shows no customer data`);
      for (const route of ["invoices", "admin/customers"]) {
        const r = await api(id, "fixed", route, { bearer: run.value });
        assert.deepEqual([r.status, r.text], [401, INVALID_TOKEN], `${id} ${route}: ${run.fence}`);
      }
    }
  }
  const runs = await lessonFencesAtFixed("A02/encryption-mode/ecb-cookie.md", ECB);
  assert.ok(runs.length >= 2, `${runs.length} cookie fences found (the Naive and Fixed flips)`);
  for (const run of runs) {
    assert.equal(run.status, 303, run.fence);
    assert.equal(run.location, `/v/${ECB}/fixed/preferences`, `${run.fence}: not the back office`);
  }
});
