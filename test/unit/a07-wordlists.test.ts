import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { A07_MAILBOXES } from "../stack/helpers.ts";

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
const STAFF = [
  "ingrid.sandberg",
  "gustav.eklund",
  "maja.lindqvist",
  "oskar.persson",
  "elin.bergstrom",
  "henrik.dahl",
  "linnea.forsberg",
  "anders.wallin",
  "saga.nilsson",
  "mattias.holmgren",
  "freja.ostberg",
  "viktor.strand",
];
const PORTAL_CUSTOMERS = ["admin", "erik.lund", "anna.berg", "sofia.nyman", "lars.holm"];

/** Every seeded secret: the shop's and portal's seeds, the mailboxes (A07_MAILBOXES), the staff SSO (Task 4). */
function seededSecrets(): Set<string> {
  const secrets = new Set<string>();
  for (const seed of ["../../targets/portal/db/init.sql", "../../targets/shop/db/init.sql"]) {
    const sql = readFileSync(new URL(seed, import.meta.url), "utf8");
    for (const m of sql.matchAll(/(?:crypt|MD5)\('([^']+)'/g)) secrets.add(m[1]!);
  }
  for (const secret of Object.values(A07_MAILBOXES)) secrets.add(secret);
  secrets.add("fjord-sysadmin-demo-only");
  secrets.add("Kanelbulle1");
  secrets.add("Vinter2021!");
  for (const user of STAFF) secrets.add(`${user.split(".")[0]}-sso-demo-only`);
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
