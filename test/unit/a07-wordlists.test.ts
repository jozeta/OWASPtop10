import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { A07_MAILBOXES, A07_STAFF } from "../stack/helpers.ts";
import { breached } from "../../targets/portal/src/variants/credential-stuffing/stuffing.ts";

// The A07 wordlists (attacker/wordlists, copied to /opt/wordlists): small, self-authored and fake.
// Each lesson finds exactly one seeded secret at a known line, so a list may hold no other one.

const dir = new URL("../../attacker/wordlists/", import.meta.url);
const lines = (name: string) => {
  const text = readFileSync(new URL(name, dir), "utf8");
  assert.ok(text.endsWith("\n"), `${name} ends with a newline`);
  return text.slice(0, -1).split("\n");
};

const LISTS = {
  "a07-passwords.txt": 40,
  "a07-forwarded.txt": 40,
  "a07-staff.txt": 14,
  "fjallgear-leak.txt": 40,
  "a07-customers.txt": 30,
  "a07-emails.txt": 30,
  "codes-3.txt": 1000,
} as const;

// The staff directory (targets/intranet/data/employees.php) in its order, as ASCII usernames.
const STAFF = A07_STAFF.map((s) => s.username);
const PORTAL_CUSTOMERS = ["admin", "erik.lund", "anna.berg", "sofia.nyman", "lars.holm"];

/** Every seeded secret: the shop's and portal's seeds, the mailboxes (A07_MAILBOXES), the staff SSO (A07_STAFF). */
function seededSecrets(): Set<string> {
  const secrets = new Set<string>();
  for (const seed of ["../../targets/portal/db/init.sql", "../../targets/shop/db/init.sql"]) {
    const sql = readFileSync(new URL(seed, import.meta.url), "utf8");
    for (const m of sql.matchAll(/(?:crypt|MD5)\('([^']+)'/g)) secrets.add(m[1]!);
  }
  for (const secret of Object.values(A07_MAILBOXES)) secrets.add(secret);
  for (const { secret } of A07_STAFF) secrets.add(secret);
  return secrets;
}

test("each A07 list has its exact length", () => {
  for (const [name, count] of Object.entries(LISTS)) {
    const list = lines(name);
    assert.equal(list.length, count, name);
    assert.equal(new Set(list).size, count, `${name} has no duplicates`);
    for (const line of list) assert.match(line, /^\S+$/, `${name}: one word per line`);
  }
});

test("the password list holds the two staff passwords at their lines", () => {
  const list = lines("a07-passwords.txt");
  assert.equal(list[22], "Kanelbulle1");
  assert.equal(list[29], "Vinter2021!");
});

test("the forwarded list is TEST-NET-3 .1 to .40", () => {
  assert.deepEqual(lines("a07-forwarded.txt"), Array.from({ length: 40 }, (_, i) => `203.0.113.${i + 1}`));
});

test("the staff list is the directory in order, then two people who left", () => {
  const list = lines("a07-staff.txt");
  assert.deepEqual(list, [...STAFF, "johan.ek", "karin.lund"]);
  assert.equal(list[9], "mattias.holmgren");
});

test("the Fjallgear leak is user:pass lines with three reused or old Nordvik passwords", () => {
  const list = lines("fjallgear-leak.txt");
  for (const line of list) assert.match(line, /^[a-z.]{3,40}:[^\s:]{4,40}$/, line);
  assert.equal(list[8], "erik.lund:lingon-2019");
  assert.equal(list[26], "sofia.nyman:cloudberry-jam-3");
  assert.equal(list[33], "lars.holm:northern-lights-9");
  const others = list.filter((_, i) => ![8, 26, 33].includes(i)).map((l) => l.split(":")[0]!);
  for (const user of others) assert.ok(!PORTAL_CUSTOMERS.includes(user) && !STAFF.includes(user), `${user} is made up`);
});

test("the customer and email lists hold the five real customers among 30", () => {
  const users = lines("a07-customers.txt");
  for (const user of PORTAL_CUSTOMERS) assert.ok(users.includes(user), user);
  for (const user of users) assert.match(user, /^[a-z]+(?:\.[a-z]+)?$/, user);
  assert.deepEqual(lines("a07-emails.txt"), users.map((u) => `${u}@nordvik.example`));
});

test("codes-3 is 000 to 999", () => {
  assert.deepEqual(lines("codes-3.txt"), Array.from({ length: 1000 }, (_, i) => String(i).padStart(3, "0")));
});

test("no list holds a seeded secret beyond the ones its lesson finds", () => {
  const allowed: Record<string, string[]> = {
    "a07-passwords.txt": ["Kanelbulle1", "Vinter2021!"],
    "fjallgear-leak.txt": ["cloudberry-jam-3", "northern-lights-9"],
  };
  const secrets = seededSecrets();
  assert.ok(secrets.size >= 25, `seeds read (${secrets.size})`);
  for (const name of Object.keys(LISTS)) {
    const words = lines(name).flatMap((l) => l.split(":"));
    for (const word of words) {
      if (secrets.has(word)) assert.ok(allowed[name]?.includes(word), `${name} holds the seeded secret ${word}`);
    }
    for (const secret of secrets) {
      if (allowed[name]?.includes(secret)) continue;
      for (const line of lines(name)) assert.ok(!line.includes(secret), `${name} contains ${secret}`);
    }
  }
});

test("every leaked password is in the breach corpus", () => {
  const corpus = readFileSync(new URL("../../targets/portal/src/variants/credential-stuffing/breached-sha1.txt", import.meta.url), "utf8");
  assert.ok(corpus.endsWith("\n"));
  const hashes = corpus.slice(0, -1).split("\n");
  for (const h of hashes) assert.match(h, /^[0-9a-f]{40}$/, h);
  assert.equal(new Set(hashes).size, 60, "the 40 leaked passwords and 20 common ones, once each");
  for (const line of lines("fjallgear-leak.txt")) assert.ok(breached(line.split(":")[1]!), line);
  for (const common of ["123456", "password", "qwerty"]) assert.ok(breached(common), common);
  // Of the seeded secrets, only Sofia's and Lars's (reused at Fjallgear) are in it: Erik still signs in.
  for (const secret of seededSecrets()) {
    assert.equal(breached(secret), ["cloudberry-jam-3", "northern-lights-9"].includes(secret), secret);
  }
  assert.equal(breached("Cloudberry-jam-3"), false, "a hash of the exact password, not a lowercased one");
});

test("no mailbox password is in any wordlist, so no lesson's cracking run finds one by accident", () => {
  const all = readdirSync(dir).filter((f) => f.endsWith(".txt"));
  assert.ok(all.length > Object.keys(LISTS).length, `every wordlist read (${all.length})`);
  for (const secret of Object.values(A07_MAILBOXES)) {
    for (const name of all) assert.ok(!readFileSync(new URL(name, dir), "utf8").includes(secret), `${name} contains the mailbox password ${secret}`);
  }
});

test("Henrik's intranet password reads like a real one and is in no wordlist (R6)", () => {
  const henrik = A07_STAFF.find((s) => s.username === "henrik.dahl")!;
  assert.equal(henrik.secret, "Fjord-Admin-2019"); // secret-scan:allow
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".txt"))) {
    assert.ok(!readFileSync(new URL(name, dir), "utf8").includes(henrik.secret), `${name} contains Henrik's password`);
  }
});
