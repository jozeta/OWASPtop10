import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

// The attacker's crypto helpers (attacker/tools), run with `python3 -I` on fixtures. They hold no AES:
// the tests encrypt and decrypt with a fixture key, the tools never see it. v8-random.py needs z3
// (python3-z3 in the attacker image) and is skipped where the host has none.

const tool = (name: string) => new URL(`../../attacker/tools/${name}`, import.meta.url).pathname;
interface Run { tokens: string[]; next: string[] }
const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/a02/${name}`, import.meta.url), "utf8")) as T;

const py = (script: string, args: string[], input?: string) =>
  spawnSync("python3", ["-I", tool(script), ...args], { encoding: "utf8", input, timeout: 120_000 });

const hasPython = spawnSync("python3", ["-I", "-c", "pass"]).status === 0;
const hasZ3 = hasPython && spawnSync("python3", ["-I", "-c", "import z3"]).status === 0;

const KEY = Buffer.from("fixture-key-0123".padEnd(16, "0").slice(0, 16)); // a fixture, not a secret
const b64u = (b: Buffer) => b.toString("base64url");
const ecb = (text: string) => { const c = createCipheriv("aes-128-ecb", KEY, null); return Buffer.concat([c.update(text, "utf8"), c.final()]); };
const unEcb = (b: Buffer) => { const d = createDecipheriv("aes-128-ecb", KEY, null); d.setAutoPadding(false); return Buffer.concat([d.update(b), d.final()]).toString("latin1"); };
const IV = Buffer.from("0f1e2d3c4b5a69788796a5b4c3d2e1f0", "hex");
const cbc = (text: string) => { const c = createCipheriv("aes-128-cbc", KEY, IV); return Buffer.concat([c.update(text, "utf8"), c.final()]); };
const unCbc = (b: Buffer) => { const d = createDecipheriv("aes-128-cbc", KEY, IV); d.setAutoPadding(false); return Buffer.concat([d.update(b), d.final()]); };

test("ecb-blocks.py split numbers the 16-byte blocks in hex", { skip: !hasPython && "python3 missing" }, () => {
  const ct = ecb("0123456789abcdefFEDCBA9876543210tail");
  const r = py("ecb-blocks.py", ["split", b64u(ct)]);
  assert.equal(r.status, 0, r.stderr);
  const rows = r.stdout.trim().split("\n");
  assert.equal(rows.length, 3);
  rows.forEach((row, i) => assert.equal(row, `${i} ${ct.subarray(i * 16, i * 16 + 16).toString("hex")}`));
});

test("ecb-blocks.py join cuts and pastes blocks into a new value (ECB cut and paste)", { skip: !hasPython && "python3 missing" }, () => {
  const a = ecb("name=erik;role=1;xxxxxxxxxxxxxxxxxxxx"); // block 0 is "name=erik;role=1"
  const b = ecb("0123456789abcdef" + "a".repeat(32));
  const r = py("ecb-blocks.py", ["join", `${b64u(a)}:0-0`, `${b64u(b)}:1-2`, `${b64u(a)}:1`]);
  assert.equal(r.status, 0, r.stderr);
  const out = Buffer.from(r.stdout.trim(), "base64url");
  assert.equal(out.length, 64);
  assert.deepEqual(out, Buffer.concat([a.subarray(0, 16), b.subarray(16, 48), a.subarray(16, 32)]));
  assert.equal(unEcb(out.subarray(0, 16)), "name=erik;role=1");
  assert.equal(unEcb(out.subarray(16, 48)), "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
});

test("ecb-blocks.py split then join of every block gives the value back", { skip: !hasPython && "python3 missing" }, () => {
  const v = b64u(ecb("x".repeat(70)));
  const n = Buffer.from(v, "base64url").length / 16;
  const r = py("ecb-blocks.py", ["join", `${v}:0-${n - 1}`]);
  assert.equal(r.stdout.trim(), v);
});

test("ecb-blocks.py flip turns a CBC block into the wanted bytes without the key", { skip: !hasPython && "python3 missing" }, () => {
  const known = "role=customer;;;";
  const wanted = "role=admin;;;;;;";
  assert.equal(known.length, 16);
  const ct = cbc(`prefs=a;theme=da${known}end`);
  assert.equal(ct.length, 48);
  const r = py("ecb-blocks.py", ["flip", b64u(ct), "1", known, wanted]);
  assert.equal(r.status, 0, r.stderr);
  const flipped = Buffer.from(r.stdout.trim(), "base64url");
  const plain = unCbc(flipped);
  assert.equal(plain.subarray(16, 32).toString("latin1"), wanted, "block 1 now reads as wanted");
  assert.notDeepEqual(plain.subarray(0, 16), unCbc(ct).subarray(0, 16), "the block before turned to noise");
  assert.deepEqual(plain.subarray(32), unCbc(ct).subarray(32), "later blocks are untouched");
});

test("ecb-blocks.py flip accepts \\xNN escapes", { skip: !hasPython && "python3 missing" }, () => {
  const ct = cbc("0123456789abcdefABCDEFGHIJKLMNOP");
  const r = py("ecb-blocks.py", ["flip", b64u(ct), "1", "ABCDEFGHIJKLMNOP", "ABCDEFGHIJKLM\\x00\\x01\\x7f"]);
  assert.equal(r.status, 0, r.stderr);
  const plain = unCbc(Buffer.from(r.stdout.trim(), "base64url"));
  assert.deepEqual(plain.subarray(16, 32), Buffer.concat([Buffer.from("ABCDEFGHIJKLM"), Buffer.from([0, 1, 0x7f])]));
});

test("ecb-blocks.py refuses what is not whole blocks, bad ranges and block 0 for flip", { skip: !hasPython && "python3 missing" }, () => {
  const v = b64u(ecb("0123456789abcdef0123456789abcdef"));
  assert.notEqual(py("ecb-blocks.py", ["split", b64u(Buffer.from("short"))]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["split", "not base64!"]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["join", `${v}:0-9`]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["join", `${v}:2-1`]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["flip", v, "0", "0123456789abcdef", "0123456789abcdeX"]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["flip", v, "1", "short", "0123456789abcdeX"]).status, 0);
});

test("mt-clone.py predicts the next five tokens of a recorded MT19937 run", { skip: !hasPython && "python3 missing" }, () => {
  const f = fixture<Run>("mt19937.json");
  assert.equal(f.tokens.length, 156);
  const r = py("mt-clone.py", [], `${f.tokens.join("\n")}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), f.next);
});

test("mt-clone.py uses the last 156 tokens and refuses fewer or malformed ones", { skip: !hasPython && "python3 missing" }, () => {
  const f = fixture<Run>("mt19937.json");
  const more = py("mt-clone.py", [], `${["0".repeat(32), ...f.tokens].join("\n")}\n`);
  assert.deepEqual(more.stdout.trim().split("\n"), f.next);
  assert.notEqual(py("mt-clone.py", [], `${f.tokens.slice(1).join("\n")}\n`).status, 0);
  assert.notEqual(py("mt-clone.py", [], `${["zz", ...f.tokens.slice(1)].join("\n")}\n`).status, 0);
});

for (const name of ["short", "long"]) {
  test(`v8-random.py predicts the next five Math.random() tokens of a Node 24 recording (${name})`, { skip: !hasZ3 && "python3 or z3 missing" }, () => {
    const f = fixture<Record<string, Run>>("v8-random.json")[name]!;
    const r = py("v8-random.py", f.tokens);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), f.next);
  });
}

test("v8-random.py says `no state found` for values that are not V8 output, and wants 5 tokens", { skip: !hasZ3 && "python3 or z3 missing" }, () => {
  const r = py("v8-random.py", ["1234567890abc", "0fedcba987654", "2468ace13579b", "13579bdf2468a", "0000000000001"]);
  assert.equal(r.stdout.trim(), "no state found");
  assert.notEqual(r.status, 0);
  assert.notEqual(py("v8-random.py", ["1", "2", "3"]).status, 0);
  assert.notEqual(py("v8-random.py", ["xyz", "2", "3", "4", "5"]).status, 0);
});

test("the helpers carry no AES: nothing imports a cipher", () => {
  for (const name of ["ecb-blocks.py", "v8-random.py", "mt-clone.py"]) {
    const src = readFileSync(tool(name), "utf8");
    assert.ok(!/\b(Crypto|cryptography|hashlib|hmac|ssl)\b.*import|^import (Crypto|cryptography)/m.test(src), `${name} imports no crypto library`);
  }
});

