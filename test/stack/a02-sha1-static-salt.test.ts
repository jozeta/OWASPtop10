import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, pbkdf2Sync } from "node:crypto";
import { SEED_PASSWORDS } from "../../targets/shop/src/a02/seed-passwords.ts";
import { ORIGINS, demoFences, getPage, inAttacker, postForm, shopDump } from "./helpers.ts";

// sha1-static-salt: the shop's password table, stolen through A03's UNION search (mounted at `search` in every
// mode), cracked with John. Vulnerable stores sha1("nordvik" + password), one salt for every row; Naive moves to
// PBKDF2-HMAC-SHA1 with 1000 rounds and the same salt; Fixed is argon2id over a pepper (its own code).

const ID = "sha1-static-salt";
const LESSON = "A02/password-storage/static-salt-sha1.md";
type Mode = "vulnerable" | "naive" | "fixed";
const base = (mode: Mode) => `${ORIGINS.shop}/v/${ID}/${mode}`;
const pw = (user: string) => SEED_PASSWORDS.find((s) => s.username === user)!.password;
const CRACKABLE = ["erik.lund", "anna.berg", "sofia.nyman", "lars.holm", "maja.ek", "lager.1"];
const STRONG = ["admin", "nils.strand", "ida.sund"];
const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

const ATTACKER = await demoFences(LESSON);
const ALL_LINKS = await demoFences(LESSON, "victim-link");
const LINKS = ALL_LINKS.filter((l) => l.startsWith("search?"));
/** The lesson's attacker-terminal fences by what they do. */
const fence = (re: RegExp, nth = 0): string => {
  const found = ATTACKER.filter((l) => re.test(l));
  assert.ok(found[nth], `no fence matches ${re}`);
  return found[nth]!;
};
const rowsOf = (dump: string) => dump.split("\n").filter(Boolean).map((l) => ({ user: l.slice(0, l.indexOf(":")), hash: l.slice(l.indexOf(":") + 1) }));
const attacker = async (line: string) => {
  const r = await inAttacker([line], 120_000);
  return { code: r.code, out: `${r.stdout}${r.stderr}` };
};
/** Which users the pot file of a stem has cracked, read back with John itself (`--show`). */
async function cracked(format: string, stem: string): Promise<string[]> {
  const r = await attacker(`john --show --format=${format} --pot=~/${stem}.pot ~/${stem}.txt`);
  return r.out.split("\n").filter((l) => /^[a-z0-9.]+:/.test(l)).map((l) => l.split(":")[0]!);
}
const signIn = (mode: Mode, user: string, secret: string) => postForm(`${base(mode)}/login`, { customer: user, secret });

test("the lesson's fences are the ones these tests replay", async () => {
  const dumps = ATTACKER.filter((l) => l.startsWith("/opt/tools/john-dump.py")).map((l) => l.split(" && ")[0]);
  assert.deepEqual(dumps, [
    `/opt/tools/john-dump.py ${ID}/vulnerable --known anna.berg:${pw("anna.berg")}`,
    `/opt/tools/john-dump.py ${ID}/vulnerable --salt nordvik`,
    `/opt/tools/john-dump.py ${ID}/naive`,
    `/opt/tools/john-dump.py ${ID}/fixed`,
  ]);
  const johns = ATTACKER.filter((l) => l.includes("OMP_NUM_THREADS=1 john "));
  assert.equal(johns.length, 5);
  for (const l of johns) assert.match(l, new RegExp(`--pot=~/(${ID}-(?:vulnerable|naive|fixed)(?:-salt)?)\\.pot ~/\\1\\.txt$`), l);
  assert.deepEqual(LINKS, (["vulnerable", "naive", "fixed"] as const).map((m) => `search?q=x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = '${ID}/${m}' -- -`));
  assert.ok(ATTACKER.includes("/opt/tools/hash-speed.py"));
  assert.deepEqual(ALL_LINKS.filter((l) => !l.startsWith("search?")), ["login"]);
  // the one sign-in is Vulnerable's landing
  assert.deepEqual(await demoFences(LESSON, "victim"), ["erik.lund", pw("erik.lund")]);
});

/** The name and description cells of every row of the victim-link's results, as the Victim pane shows them (one page). */
async function pageRows(mode: Mode): Promise<Array<[string, string]>> {
  const link = LINKS[["vulnerable", "naive", "fixed"].indexOf(mode)]!;
  const r = await getPage(`${base(mode)}/search?${new URLSearchParams({ q: link.slice(link.indexOf("=") + 1) })}`);
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, />Next<\/a>/, `${mode}: the dump fits one page`);
  return [...r.text.matchAll(/<tr><td class="cell-clip">(.*?)<\/td><td class="cell-clip muted-cell">(.*?)<\/td><td class="num">/g)].map((m) => [m[1]!, m[2]!]);
}

test("every mode's dump has nine rows on one page, the same rows the helper reads", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const dump = rowsOf(await shopDump(ID, mode)).sort((a, b) => (a.user < b.user ? -1 : 1));
    assert.equal(dump.length, 9, mode);
    const shown = (await pageRows(mode)).filter(([name]) => SEED_PASSWORDS.some((s) => s.username === name)).map(([user, hash]) => ({ user, hash }));
    assert.deepEqual(shown, dump, `${mode}: the results table`);
  }
});

test("vulnerable: the rows are sha1('nordvik' + password), and maja.ek and lager.1 have the same hash", async () => {
  const rows = rowsOf(await shopDump(ID, "vulnerable"));
  const hashOf = (u: string) => rows.find((r) => r.user === u)!.hash;
  for (const s of SEED_PASSWORDS) assert.equal(hashOf(s.username), sha1(`nordvik${s.password}`), s.username);
  assert.equal(hashOf("maja.ek"), hashOf("lager.1"));
});

test("vulnerable: Anna's own row gives the salt (dynamic_24), the salt cracks the table (dynamic_25), and Erik signs in", async () => {
  const known = await attacker(fence(/john-dump\.py sha1-static-salt\/vulnerable --known/));
  assert.equal(known.code, 0, known.out);
  assert.match(known.out, new RegExp(`anna\\.berg:\\$dynamic_24\\$[0-9a-f]{40}\\$${pw("anna.berg")}`));
  assert.match(known.out, /nordvik/);
  assert.deepEqual(await cracked("dynamic_24", `${ID}-vulnerable-salt`), ["anna.berg"]);
  // the dump fence empties the pot itself, so the fence cracks the same way every time it is played
  for (const round of [1, 2]) {
    const run = await attacker(fence(/--salt nordvik/));
    assert.equal(run.code, 0, `round ${round}: ${run.out}`);
    assert.equal(run.out.split("\n").filter((l) => /^[a-z0-9.]+:\$dynamic_25\$[0-9a-f]{40}\$nordvik$/.test(l)).length, 9, "nine dump lines");
    assert.doesNotMatch(run.out, /No password hashes left/, `round ${round}`);
    assert.match(run.out, /5g 0:/, `round ${round}: John counts hashes, and two rows share one`);
    assert.deepEqual((await cracked("dynamic_25", `${ID}-vulnerable`)).sort(), [...CRACKABLE].sort(), `round ${round}`);
    for (const u of STRONG) assert.ok(!(await cracked("dynamic_25", `${ID}-vulnerable`)).includes(u), u);
  }
  const r = await signIn("vulnerable", "erik.lund", pw("erik.lund"));
  assert.equal(r.status, 303);
  const cookie = r.setCookies[0]!.split(";")[0]!;
  assert.match((await getPage(`${base("vulnerable")}/account`, cookie)).text, /Welcome back, erik\.lund/);
  assert.equal((await signIn("vulnerable", "erik.lund", "wrong")).status, 200);
});

test("naive: PBKDF2-1000 rows with one salt, dynamic_25 loads nothing, pbkdf2-hmac-sha1 cracks the six, and maja.ek and lager.1 still share a hash", async () => {
  const rows = rowsOf(await shopDump(ID, "naive"));
  assert.equal(rows.length, 9);
  const hashOf = (u: string) => rows.find((r) => r.user === u)!.hash;
  for (const s of SEED_PASSWORDS) assert.equal(hashOf(s.username), `pbkdf2_sha1$1000$nordvik$${pbkdf2Sync(s.password, "nordvik", 1000, 20, "sha1").toString("hex")}`, s.username);
  assert.equal(hashOf("maja.ek"), hashOf("lager.1"), "one salt for everyone");
  const plain = await attacker(fence(/john-dump\.py sha1-static-salt\/naive/));
  assert.equal(plain.out.split("\n").filter((l) => /^[a-z0-9.]+:\$pbkdf2-hmac-sha1\$1000\.[0-9a-f]+\.[0-9a-f]{40}$/.test(l)).length, 9, "nine dump lines");
  assert.match(plain.out, /No password hashes loaded/);
  assert.deepEqual(await cracked("pbkdf2-hmac-sha1", `${ID}-naive`), []);
  const real = await attacker(fence(/--format=pbkdf2-hmac-sha1/));
  assert.equal(real.code, 0, real.out);
  assert.deepEqual((await cracked("pbkdf2-hmac-sha1", `${ID}-naive`)).sort(), [...CRACKABLE].sort());
  for (const u of STRONG) assert.ok(!(await cracked("pbkdf2-hmac-sha1", `${ID}-naive`)).includes(u), u);
  const r = await signIn("naive", "erik.lund", pw("erik.lund"));
  assert.equal(r.status, 303);
  assert.equal((await signIn("naive", "erik.lund", "wrong")).status, 200);
});

test("fixed: hash-speed.py prints four rows, MD5 and SHA-1 at the top, then PBKDF2 and argon2id below, and argon2id is below 1000", async () => {
  const run = await attacker(fence(/^\/opt\/tools\/hash-speed\.py$/));
  assert.equal(run.code, 0, run.out);
  const rates = run.out.split("\n").slice(1).filter((l) => l.trim() !== "").map((l) => Number(l.slice(32).replace(/ /g, "")));
  assert.equal(rates.length, 4, run.out);
  // MD5 against SHA-1 depends on the CPU and the John build; only the slow schemes are ordered.
  for (let i = 2; i < 4; i++) assert.ok(rates[i]! < rates[i - 1]!, `row ${i}: ${rates.join(", ")}`);
  assert.ok(rates[0]! >= 10_000_000, `MD5 in the millions: ${rates[0]}`);
  assert.ok(rates[1]! >= 10_000_000, `SHA-1 in the millions: ${rates[1]}`);
  assert.ok(rates[2]! >= 1_000 && rates[2]! < 1_000_000, `PBKDF2-1000: ${rates[2]}`);
  assert.ok(rates[3]! < 1000, `argon2id: ${rates[3]}`);
});

test("fixed: every row is a distinct argon2id PHC string, John's other formats load nothing, and argon2 cracks nothing in ten seconds", async () => {
  const rows = rowsOf(await shopDump(ID, "fixed"));
  for (const r of rows) assert.match(r.hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/, r.user);
  assert.equal(new Set(rows.map((r) => r.hash)).size, 9);
  const lesson = fence(/john-dump\.py sha1-static-salt\/fixed/);
  for (const format of ["dynamic_25", "pbkdf2-hmac-sha1"]) {
    assert.match((await attacker(lesson.replace("--format=argon2", `--format=${format}`))).out, /No password hashes loaded/, format);
  }
  const run = await attacker(lesson);
  assert.match(run.out, /0g /, run.out);
  assert.match(run.out, /\d+(\.\d+)?[KM]?c\/s/, run.out);
  assert.deepEqual(await cracked("argon2", `${ID}-fixed`), []);
});

test("fixed: the right password signs in, a wrong one, the SHA-1 of it, the stored row and an unknown user are refused", async () => {
  const r = await signIn("fixed", "erik.lund", pw("erik.lund"));
  assert.equal(r.status, 303);
  const cookie = r.setCookies[0]!.split(";")[0]!;
  assert.match((await getPage(`${base("fixed")}/account`, cookie)).text, /Welcome back, erik\.lund/);
  assert.equal((await signIn("fixed", "erik.lund", "lingonberry-2020")).status, 200);
  assert.equal((await signIn("fixed", "erik.lund", sha1(`nordvik${pw("erik.lund")}`))).status, 200);
  assert.equal((await signIn("fixed", "no.such.user", "x")).status, 200);
  const stolen = rowsOf(await shopDump(ID, "fixed")).find((x) => x.user === "erik.lund")!.hash;
  assert.equal((await signIn("fixed", "erik.lund", stolen)).status, 200);
});

test("a stolen row is not a password in any mode, and the stock room account signs nobody in", async () => {
  assert.equal((await signIn("vulnerable", "lager.1", pw("lager.1"))).status, 200);
  const row = rowsOf(await shopDump(ID, "vulnerable")).find((x) => x.user === "erik.lund")!.hash;
  for (const mode of ["vulnerable", "naive", "fixed"] as const) assert.equal((await signIn(mode, "erik.lund", row)).status, 200, mode);
});
