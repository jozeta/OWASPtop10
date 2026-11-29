import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SEED_PASSWORDS } from "../../targets/shop/src/a02/seed-passwords.ts";
import { ORIGINS, compose, demoFences, getPage, inAttacker, postForm, shopDump, shopSql } from "./helpers.ts";

// md5-unsalted: the shop's password table, stolen through A03's UNION search (the same search is mounted at
// `search` in every mode), cracked with John. Vulnerable stores md5(password); Naive md5(salt + password) with
// a random salt per row; Fixed argon2id over an HMAC pepper. The deciding code is in the mode files.

const ID = "md5-unsalted";
const LESSON = "A02/password-storage/unsalted-md5.md";
type Mode = "vulnerable" | "naive" | "fixed";
const base = (mode: Mode) => `${ORIGINS.shop}/v/${ID}/${mode}`;
const pw = (user: string) => SEED_PASSWORDS.find((s) => s.username === user)!.password;
const CRACKABLE = ["erik.lund", "anna.berg", "sofia.nyman", "lars.holm", "maja.ek", "lager.1"];
const STRONG = ["admin", "nils.strand", "ida.sund"];
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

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
/** Which users the pot file of a mode has cracked, read back with John itself (`--show`). */
async function cracked(mode: Mode, format: string): Promise<string[]> {
  const r = await attacker(`john --show --format=${format} --pot=~/${ID}-${mode}.pot ~/${ID}-${mode}.txt`);
  return r.out.split("\n").filter((l) => /^[a-z0-9.]+:/.test(l)).map((l) => l.split(":")[0]!);
}
const signIn = (mode: Mode, user: string, secret: string) => postForm(`${base(mode)}/login`, { customer: user, secret });

test("the lesson's fences are the ones these tests replay", async () => {
  const dumps = ATTACKER.filter((l) => l.startsWith("/opt/tools/john-dump.py"));
  assert.deepEqual(dumps, ["vulnerable", "naive", "fixed"].map((m) => `/opt/tools/john-dump.py ${ID}/${m}`));
  assert.equal(ATTACKER.filter((l) => l.startsWith("OMP_NUM_THREADS=1 john ")).length, 4);
  for (const l of ATTACKER.filter((x) => x.includes(" john "))) assert.match(l, new RegExp(`--pot=~/${ID}-(vulnerable|naive|fixed)\\.pot ~/${ID}-(vulnerable|naive|fixed)\\.txt$`), l);
  assert.deepEqual(LINKS, (["vulnerable", "naive", "fixed"] as const).map((m) => `search?q=x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = '${ID}/${m}' -- -`));
  assert.deepEqual(ALL_LINKS.filter((l) => !l.startsWith("search?")), ["login"]);
  assert.deepEqual(await demoFences(LESSON, "victim"), ["erik.lund", pw("erik.lund")]);
});

/** The name and description cells of every row of the victim-link's results, page by page, as the Victim pane shows them. */
async function pageRows(mode: Mode): Promise<Array<[string, string]>> {
  const link = LINKS[["vulnerable", "naive", "fixed"].indexOf(mode)]!;
  const q = link.slice(link.indexOf("=") + 1);
  const rows: Array<[string, string]> = [];
  for (let page = 1; page <= 5; page++) {
    const r = await getPage(`${base(mode)}/search?${new URLSearchParams({ q, page: String(page) })}`);
    assert.equal(r.status, 200);
    for (const m of r.text.matchAll(/<tr><td class="cell-clip">(.*?)<\/td><td class="cell-clip muted-cell">(.*?)<\/td><td class="num">/g)) rows.push([m[1]!, m[2]!]);
    if (!/>Next<\/a>/.test(r.text)) break;
  }
  return rows;
}

test("every mode's dump has nine rows; the victim-link page shows the same rows, and john-dump.py's file is those rows", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    // the page orders by name; the helper returns seed order
    const dump = rowsOf(await shopDump(ID, mode)).sort((a, b) => (a.user < b.user ? -1 : 1));
    assert.equal(dump.length, 9, mode);
    const shown = (await pageRows(mode)).filter(([name]) => SEED_PASSWORDS.some((s) => s.username === name)).map(([user, hash]) => ({ user, hash }));
    assert.deepEqual(shown, dump, `${mode}: the results table`);
    const dumped = await attacker(`/opt/tools/john-dump.py ${ID}/${mode}`);
    assert.equal(dumped.code, 0, dumped.out);
    const file = (await attacker(`cat ~/${ID}-${mode}.txt`)).out.trim().split("\n");
    assert.deepEqual(file.map((l) => l.split(":")[0]), dump.map((r) => r.user), `${mode}: the file's users`);
    for (const [i, line] of file.entries()) {
      const hash = dump[i]!.hash;
      // the same value in John's notation: the hash itself, the salt moved to the end, or the PHC string whole
      assert.ok(line.includes(mode === "naive" ? hash.split("$")[1]! : hash), `${mode}: ${line}`);
      if (mode === "naive") assert.ok(line.endsWith(`$${hash.split("$")[0]}`), line);
    }
  }
});

test("vulnerable: one results page shows all nine rows, with maja.ek and lager.1 side by side on the same hash", async () => {
  const link = LINKS[0]!;
  const r = await getPage(`${base("vulnerable")}/search?${new URLSearchParams({ q: link.slice(link.indexOf("=") + 1) })}`);
  assert.doesNotMatch(r.text, />Next<\/a>/);
  const cells = [...r.text.matchAll(/<tr><td class="cell-clip">(.*?)<\/td><td class="cell-clip muted-cell">(.*?)<\/td>/g)].map((m) => [m[1]!, m[2]!]);
  assert.equal(cells.length, 9);
  const hash = (u: string) => cells.find(([n]) => n === u)![1];
  assert.equal(hash("maja.ek"), hash("lager.1"));
});

test("vulnerable: the rows are md5(password), and maja.ek and lager.1 have the same hash", async () => {
  const rows = rowsOf(await shopDump(ID, "vulnerable"));
  const hashOf = (u: string) => rows.find((r) => r.user === u)!.hash;
  for (const s of SEED_PASSWORDS) assert.equal(hashOf(s.username), md5(s.password), s.username);
  assert.equal(hashOf("maja.ek"), hashOf("lager.1"));
});

test("vulnerable: John's raw-md5 run cracks six of the nine, every time the lesson's fences are played, and the cracked password signs in as Erik", async () => {
  // no pot clean-up here: the dump fence empties the pot itself, so a rehearsal and the talk crack the same way
  for (const round of [1, 2]) {
    assert.equal((await attacker(fence(/john-dump\.py md5-unsalted\/vulnerable/))).code, 0);
    const run = await attacker(fence(/--format=raw-md5.*md5-unsalted-vulnerable/));
    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /No password hashes left/, `round ${round}`);
    assert.match(run.out, /5g 0:/, `round ${round}: John counts hashes, and two rows share one`);
    assert.deepEqual((await cracked("vulnerable", "raw-md5")).sort(), [...CRACKABLE].sort(), `round ${round}`);
    for (const u of STRONG) assert.ok(!(await cracked("vulnerable", "raw-md5")).includes(u), u);
  }
  const r = await signIn("vulnerable", "erik.lund", pw("erik.lund"));
  assert.equal(r.status, 303);
  const cookie = r.setCookies[0]!.split(";")[0]!;
  assert.match((await getPage(`${base("vulnerable")}/account`, cookie)).text, /Welcome back, erik\.lund/);
  assert.equal((await signIn("vulnerable", "erik.lund", "wrong")).status, 200);
});

test("naive: salted rows differ, raw-md5 loads nothing, and dynamic_4 cracks the same six", async () => {
  const rows = rowsOf(await shopDump(ID, "naive"));
  const hashOf = (u: string) => rows.find((r) => r.user === u)!.hash;
  for (const r of rows) assert.match(r.hash, /^[0-9a-f]{16}\$[0-9a-f]{32}$/, r.user);
  assert.notEqual(hashOf("maja.ek"), hashOf("lager.1"));
  for (const s of SEED_PASSWORDS) {
    const [salt, hash] = hashOf(s.username).split("$");
    assert.equal(hash, md5(salt + s.password), s.username);
  }
  await attacker(`true > ~/${ID}-naive.pot`);
  const dump = await attacker(fence(/john-dump\.py md5-unsalted\/naive/));
  assert.equal(dump.code, 0, dump.out);
  assert.match((await attacker(`cat ~/${ID}-naive.txt`)).out, /:\$dynamic_4\$[0-9a-f]{32}\$[0-9a-f]{16}\n/);
  const plain = await attacker(fence(/--format=raw-md5.*md5-unsalted-naive/));
  assert.match(plain.out, /No password hashes loaded/);
  assert.deepEqual(await cracked("naive", "dynamic_4"), []);
  const real = await attacker(fence(/--format=dynamic_4/));
  assert.equal(real.code, 0, real.out);
  assert.deepEqual((await cracked("naive", "dynamic_4")).sort(), [...CRACKABLE].sort());
  const r = await signIn("naive", "erik.lund", pw("erik.lund"));
  assert.equal(r.status, 303);
});

test("fixed: every row is a distinct argon2id PHC string with m=19456,t=2,p=1, and John's other formats load nothing", async () => {
  const rows = rowsOf(await shopDump(ID, "fixed"));
  for (const r of rows) assert.match(r.hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/, r.user);
  assert.equal(new Set(rows.map((r) => r.hash)).size, 9);
  assert.notEqual(rows.find((r) => r.user === "maja.ek")!.hash, rows.find((r) => r.user === "lager.1")!.hash);
  assert.equal((await attacker(fence(/john-dump\.py md5-unsalted\/fixed/))).code, 0);
  assert.match((await attacker(fence(/--format=raw-md5.*md5-unsalted-naive/).replace(/naive/g, "fixed"))).out, /No password hashes loaded/);
  assert.match((await attacker(fence(/--format=dynamic_4/).replace(/naive/g, "fixed"))).out, /No password hashes loaded/);
});

test("fixed: John cracks nothing in ten seconds and prints its speed", async () => {
  await attacker(`true > ~/${ID}-fixed.pot`);
  await attacker(fence(/john-dump\.py md5-unsalted\/fixed/));
  const run = await attacker(fence(/--format=argon2/));
  assert.match(run.out, /0g /, run.out);
  assert.match(run.out, /\d+(\.\d+)?[KM]?c\/s/, run.out);
  assert.deepEqual(await cracked("fixed", "argon2"), []);
});

test("fixed: the right password signs in, a wrong one and a password that is only the hash are refused", async () => {
  const r = await signIn("fixed", "erik.lund", pw("erik.lund"));
  assert.equal(r.status, 303);
  const cookie = r.setCookies[0]!.split(";")[0]!;
  assert.match((await getPage(`${base("fixed")}/account`, cookie)).text, /Welcome back, erik\.lund/);
  assert.equal((await signIn("fixed", "erik.lund", "lingonberry-2020")).status, 200);
  assert.equal((await signIn("fixed", "erik.lund", "")).status, 200);
  assert.equal((await signIn("fixed", "no.such.user", "x")).status, 200);
  // the stolen row is not a password
  const stolen = rowsOf(await shopDump(ID, "fixed")).find((x) => x.user === "erik.lund")!.hash;
  assert.equal((await signIn("fixed", "erik.lund", stolen)).status, 200);
});

test("the stock room account has no shop user, so its cracked password signs nobody in", async () => {
  assert.equal((await signIn("vulnerable", "lager.1", pw("lager.1"))).status, 200);
});

test("the pepper appears in no table: its SHA-256 is served on loopback only, and no column holds its hex or base64", async () => {
  const digest = await compose("exec", "-T", "shop", "node", "-e", "fetch('http://127.0.0.1:3000/__test/a02/pepper-digest').then(r=>r.text()).then(t=>console.log(t))");
  assert.equal(digest.code, 0, digest.stderr);
  assert.match(digest.stdout.trim(), /^[0-9a-f]{64}$/);
  // not reachable from the attacker's side of the network, nor through the gateway
  const viaAttacker = await attacker("curl -s -o /dev/null -w '%{http_code}' http://10.68.0.11:3000/__test/a02/pepper-digest");
  assert.equal(viaAttacker.out.trim(), "404");
  assert.equal((await getPage(`${ORIGINS.shop}/__test/a02/pepper-digest`)).status, 404);
  // the pepper itself is not in the database: the digest cannot be inverted, so check every stored value for a 32-byte
  // blob in hex or base64 that hashes to it
  const all = (await shopSql("SELECT password_hash FROM nordvik_a02.password_store")).split("\n").filter(Boolean);
  assert.ok(all.length >= 27);
  const want = digest.stdout.trim();
  for (const value of all) {
    const candidates = [value, ...value.split("$")];
    for (const c of candidates) {
      for (const bytes of [Buffer.from(c, "hex"), Buffer.from(c, "base64")]) {
        assert.notEqual(createHash("sha256").update(bytes).digest("hex"), want, `a stored value holds the pepper: ${value}`);
      }
    }
  }
  // and no column of the whole shop schema holds it either
  const columns = (await shopSql("SELECT table_schema, table_name, column_name FROM information_schema.columns WHERE table_schema IN ('nordvik','nordvik_a02') AND data_type IN ('varchar','text','char','blob','longtext')")).split("\n").filter(Boolean);
  assert.ok(columns.length > 5);
  for (const line of columns) {
    const [schema, table, column] = line.split("\t");
    const values = (await shopSql(`SELECT \`${column}\` FROM \`${schema}\`.\`${table}\``)).split("\n").filter(Boolean);
    for (const value of values) for (const bytes of [Buffer.from(value, "hex"), Buffer.from(value, "base64")]) assert.notEqual(createHash("sha256").update(bytes).digest("hex"), want, `${schema}.${table}.${column}`);
  }
});

test("an empty scope makes the sign-in say it is unavailable", async () => {
  await shopSql("DELETE FROM nordvik_a02.password_store WHERE scope = 'md5-unsalted/vulnerable'");
  try {
    const page = await getPage(`${base("vulnerable")}/login`);
    assert.equal(page.status, 503);
    assert.match(page.text, /Sign-in is unavailable/);
    assert.equal((await signIn("vulnerable", "erik.lund", pw("erik.lund"))).status, 503);
  } finally {
    const r = await compose("restart", "shop");
    assert.equal(r.code, 0, r.stderr);
    for (let i = 0; i < 60 && (await getPage(`${ORIGINS.shop}/healthz`).catch(() => ({ status: 0 }))).status !== 200; i++) await new Promise((res) => setTimeout(res, 1000));
  }
  assert.equal((await signIn("vulnerable", "erik.lund", pw("erik.lund"))).status, 303);
});
