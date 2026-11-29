import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The A10 wordlists (attacker/wordlists, copied to /opt/wordlists): the host numbers and the ports an
// attacker sweeps through an SSRF, one per line.

const dir = new URL("../../attacker/wordlists/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir), "utf8");

test("a10-hosts.txt is 1 to 30, one per line", () => {
  assert.equal(read("a10-hosts.txt"), Array.from({ length: 30 }, (_, i) => `${i + 1}\n`).join(""));
});

test("a10-ports.txt is the twelve ports, one per line", () => {
  assert.equal(read("a10-ports.txt"), [21, 22, 25, 80, 443, 3000, 4000, 4001, 5432, 6379, 8000, 8080].map((p) => `${p}\n`).join(""));
});
