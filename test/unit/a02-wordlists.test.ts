import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The A02 wordlists (attacker/wordlists, copied to /opt/wordlists): small, self-authored and fake.
// John cracks the lessons' stolen hashes with them: each list holds exactly the secrets the lesson
// is meant to find, and none that it is not.

const dir = new URL("../../attacker/wordlists/", import.meta.url);
const lines = (name: string) => {
  const text = readFileSync(new URL(name, dir), "utf8");
  assert.ok(text.endsWith("\n"), `${name} ends with a newline`);
  const all = text.slice(0, -1).split("\n");
  assert.ok(all.every((l) => l.length > 0 && l === l.trim()), `${name} has no blank or padded lines`);
  assert.equal(new Set(all).size, all.length, `${name} has no duplicate`);
  return all;
};

test("a02-passwords.txt holds the crackable demo passwords and not the strong ones", () => {
  const list = lines("a02-passwords.txt");
  assert.ok(list.length >= 90 && list.length <= 130, `about 100 lines, got ${list.length}`);
  for (const found of ["lingonberry-2021", "cloudberry-jam-3", "northern-lights-9", "fika-at-three-4", "midsommar-pole-7"]) {
    assert.ok(list.includes(found), `${found} is in the list`);
  }
  for (const strong of ["archipelago-ferry-2", "reindeer-moss-8", "nordvik-admin-demo-only"]) {
    assert.ok(!list.includes(strong), `${strong} is not in the list`);
  }
});

test("a02-salts.txt is about 30 company and product words, with nordvik", () => {
  const list = lines("a02-salts.txt");
  assert.ok(list.length >= 25 && list.length <= 40, `about 30 lines, got ${list.length}`);
  assert.ok(list.includes("nordvik"));
});

test("a02-jwt-secrets.txt is about 40 common default secrets, with nordvik2021", () => {
  const list = lines("a02-jwt-secrets.txt");
  assert.ok(list.length >= 35 && list.length <= 50, `about 40 lines, got ${list.length}`);
  assert.ok(list.includes("nordvik2021"));
  assert.ok(list.includes("your-256-bit-secret"), "jwt.io's sample secret: the jwt-weak-secret Naive mode's");
  // The Club's signing key and the share-link key must stay out of reach of a wordlist.
  assert.ok(!list.some((l) => /DEMO-CLUB-SIGNING-KEY/i.test(l)));
});
