import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// The A05 wordlist (attacker/wordlists, copied to /opt/wordlists): the leftover files an attacker
// asks a web server for after a careless deploy, one per line, for ffuf.

const dir = new URL("../../attacker/wordlists/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8");

const LEFTOVERS = [
  ".git/HEAD",
  ".git/config",
  ".env",
  ".env.bak",
  "config.php.bak",
  "config.php~",
  ".DS_Store",
  "backup.zip",
  "backup.tar.gz",
  "handbook-backup.tar.gz",
  "site.tar.gz",
  "db.sql",
  "dump.sql",
  ".svn/entries",
  ".htpasswd",
  "phpinfo.php",
  "server-status",
];

test("a05-leftovers.txt is the 17 leftover paths, in order, one per line", () => {
  const text = read("a05-leftovers.txt");
  assert.ok(text.endsWith("\n"), "it ends with a newline");
  const lines = text.slice(0, -1).split("\n");
  assert.deepEqual(lines, LEFTOVERS);
  assert.equal(new Set(lines).size, 17, "no duplicates");
  assert.ok(lines.every((l) => l.length > 0 && l.length <= 40), "none empty or longer than 40 characters");
});

// The A05 lessons' passwords: none may be found by a wordlist, or a lesson would show an attack it doesn't teach.
// The factory default `admin` is the exception: a factory default is public by definition (the vendor's
// guide prints it), and it is already a word in a02-passwords.txt, a02-jwt-secrets.txt, a07-customers.txt
// and common-paths.txt.
const A05_SECRETS = [
  "fjordprint", // secret-scan:allow (Fjordprint's factory service password, fake)
  "Skrivare#Nordvik-2021", // secret-scan:allow (Naive's changed admin password, fake)
  "Lyktgubbe-Skrivare-77", // secret-scan:allow (Fixed's henrik.dahl password, fake)
  "Midnattsol-Handbook-19", // secret-scan:allow (the handbook editor's old password, fake)
  "Kvällssol-Handbok-22", // secret-scan:allow (Fixed's rotated handbook password, fake)
  "DEMO-REPORTS-DB-PASSWORD-NOT-REAL", // secret-scan:allow
  "DEMO-BANKGIROT-SFTP-NOT-REAL", // secret-scan:allow
  "DEMO-ATTACKER-ACCESS-KEY-NOT-REAL", // secret-scan:allow
  "DEMO-ATTACKER-SECRET-KEY-NOT-REAL", // secret-scan:allow
];

test("no A05 password is a word in any wordlist (the factory admin aside)", () => {
  const lists = readdirSync(dir).filter((f) => f.endsWith(".txt"));
  assert.ok(lists.length >= 15, `the wordlists are found, got ${lists.length}`);
  for (const list of lists) {
    const words = new Set(read(list).split("\n").map((w) => w.trim().toLowerCase()));
    for (const secret of A05_SECRETS) assert.ok(!words.has(secret.toLowerCase()), `${secret} is not a word in ${list}`);
  }
});

test("the factory admin is already public: it is a word in the older lists", () => {
  for (const list of ["a02-passwords.txt", "a02-jwt-secrets.txt", "a07-customers.txt", "common-paths.txt"]) {
    assert.ok(read(list).split("\n").includes("admin"), `admin is in ${list}`);
  }
});

test("the exemption is exactly the one factory password that is admin: every other factory password is checked", () => {
  const variants = new URL("../../targets/intranet/src/variants/default-credentials/", import.meta.url);
  const factories = ["vulnerable.php", "naive.php", "fixed.php"].flatMap((f) =>
    [...readFileSync(new URL(f, variants), "utf8").matchAll(/factory\('([^']*)'\)/g)].map((m) => m[1]!),
  );
  assert.ok(factories.length > 0, "the factory passwords are found");
  const exempt = factories.filter((p) => !A05_SECRETS.includes(p));
  assert.deepEqual([...new Set(exempt)], ["admin"], "admin is the only factory password the wordlist check leaves out");
  assert.ok(!A05_SECRETS.includes("admin"));
});
