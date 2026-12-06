// A08 unsigned-update: the desktop agent's three update policies (R7) against a feed the test serves from memory, and
// the install's bounds. Vulnerable installs whatever package arrives; Naive checks the package against the hash in the
// same unsigned manifest; Fixed checks the manifest's Ed25519 signature with the pinned release key first, so a
// manifest signed by any other key (a swapped one, F5) is refused before the package is even downloaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POLICIES } from "../../targets/agent/src/variants/unsigned-update/index.ts";
import { ManifestError, isFeedFile, newer, parseManifest, sha256Hex } from "../../targets/agent/src/release.ts";
import type { Release, Refusal } from "../../targets/agent/src/release.ts";
import { LOG_CAP, install, runInstallScript } from "../../targets/agent/src/install.ts";

const nordvik = generateKeyPairSync("ed25519");
const attacker = generateKeyPairSync("ed25519");

const GENUINE = Buffer.from("genuine package bytes");
const SWAPPED = Buffer.from("the attacker's package bytes");
const manifestFor = (pkg: Buffer) => Buffer.from(`${JSON.stringify({ version: "4.2.1", file: "nordvik-desktop-4.2.1.tar.gz", sha256: sha256Hex(pkg) })}\n`);

/** A feed served from memory: the files by name, and the names asked for, in order. */
function feed(files: Record<string, Buffer>): { download: (name: string) => Promise<Buffer>; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    download: async (name) => {
      asked.push(name);
      const f = files[name];
      if (!f) throw new ManifestError(`${name}: the server answered 404.`);
      return f;
    },
  };
}

const genuineFeed = () => {
  const manifest = manifestFor(GENUINE);
  return { "latest.json": manifest, "latest.json.sig": sign(null, manifest, nordvik.privateKey), "nordvik-desktop-4.2.1.tar.gz": GENUINE };
};

const isRelease = (r: Release | Refusal): r is Release => !("refused" in r);

test("the policies: Vulnerable and Naive fetch plain http with none and sha256, Fixed https with ed25519, each its own mode's feed", () => {
  assert.equal(POLICIES.vulnerable.feed, "http://portal.nordvik.example/v/unsigned-update/vulnerable/downloads/");
  assert.equal(POLICIES.naive.feed, "http://portal.nordvik.example/v/unsigned-update/naive/downloads/");
  assert.equal(POLICIES.fixed.feed, "https://portal.nordvik.example/v/unsigned-update/fixed/downloads/");
  assert.deepEqual([POLICIES.vulnerable.verify, POLICIES.naive.verify, POLICIES.fixed.verify], ["none", "sha256", "ed25519"]);
});

test("every mode installs the genuine release", async () => {
  for (const [mode, policy] of Object.entries(POLICIES)) {
    const r = await policy.fetchRelease(feed(genuineFeed()).download, nordvik.publicKey);
    assert.ok(isRelease(r), mode);
    assert.deepEqual(r.pkg, GENUINE, mode);
    assert.equal(r.manifest.version, "4.2.1");
  }
});

test("a swapped package under the genuine manifest: Vulnerable installs it, Naive and Fixed refuse it as a checksum mismatch", async () => {
  const files = { ...genuineFeed(), "nordvik-desktop-4.2.1.tar.gz": SWAPPED };
  const v = await POLICIES.vulnerable.fetchRelease(feed(files).download, nordvik.publicKey);
  assert.ok(isRelease(v));
  assert.deepEqual(v.pkg, SWAPPED);
  for (const mode of ["naive", "fixed"] as const) {
    const r = await POLICIES[mode].fetchRelease(feed(files).download, nordvik.publicKey);
    assert.ok(!isRelease(r), mode);
    assert.equal(r.refused, "checksum mismatch");
    assert.equal(r.log[0], "Update refused: checksum mismatch.");
    assert.ok(r.log.some((l) => l.includes(sha256Hex(SWAPPED))), "the log names the hash it got");
  }
});

test("a swapped package with a manifest naming its hash: Vulnerable and Naive install it; Fixed refuses the unsigned manifest (the old signature)", async () => {
  const files = { ...genuineFeed(), "latest.json": manifestFor(SWAPPED), "nordvik-desktop-4.2.1.tar.gz": SWAPPED };
  for (const mode of ["vulnerable", "naive"] as const) {
    const r = await POLICIES[mode].fetchRelease(feed(files).download, nordvik.publicKey);
    assert.ok(isRelease(r), mode);
    assert.deepEqual(r.pkg, SWAPPED, mode);
  }
  const f = feed(files);
  const r = await POLICIES.fixed.fetchRelease(f.download, nordvik.publicKey);
  assert.ok(!isRelease(r));
  assert.equal(r.refused, "signature invalid");
  assert.deepEqual(f.asked, ["latest.json", "latest.json.sig"], "the package is never downloaded");
});

test("Fixed: a manifest signed by another key is refused, though the signature is a valid Ed25519 signature of it (F5)", async () => {
  const manifest = manifestFor(SWAPPED);
  const files = { "latest.json": manifest, "latest.json.sig": sign(null, manifest, attacker.privateKey), "nordvik-desktop-4.2.1.tar.gz": SWAPPED };
  const r = await POLICIES.fixed.fetchRelease(feed(files).download, nordvik.publicKey);
  assert.ok(!isRelease(r));
  assert.equal(r.refused, "signature invalid");
  assert.equal(r.log[0], "Update refused: signature invalid.");
  // The same files with the attacker's key pinned would pass: the pinned key is the whole check.
  assert.ok(isRelease(await POLICIES.fixed.fetchRelease(feed(files).download, attacker.publicKey)));
});

test("Fixed: a missing signature is refused as \"signature invalid\", never skipped, and the package is never downloaded", async () => {
  const files: Record<string, Buffer> = genuineFeed();
  delete files["latest.json.sig"];
  const f = feed(files);
  const r = await POLICIES.fixed.fetchRelease(f.download, nordvik.publicKey);
  assert.ok(!isRelease(r));
  assert.equal(r.refused, "signature invalid");
  assert.equal(r.log[0], "Update refused: signature invalid.");
  assert.deepEqual(f.asked, ["latest.json", "latest.json.sig"]);
});

test("parseManifest takes the three fields and refuses anything else as a manifest", () => {
  assert.deepEqual(parseManifest(manifestFor(GENUINE)), { version: "4.2.1", file: "nordvik-desktop-4.2.1.tar.gz", sha256: sha256Hex(GENUINE) });
  // wifi-swap.py's own format (json.dumps with spaces) reads the same.
  assert.equal(parseManifest(Buffer.from(`{"version": "4.2.1", "file": "nordvik-desktop-4.2.1.tar.gz", "sha256": "${"a".repeat(64)}"}\n`)).version, "4.2.1");
  for (const bad of ["", "[]", "null", '{"version":"4.2.1"}', `{"version":"4.2","file":"nordvik-desktop-4.2.1.tar.gz","sha256":"${"a".repeat(64)}"}`, `{"version":"4.2.1","file":"../x.tar.gz","sha256":"${"a".repeat(64)}"}`, `{"version":"4.2.1","file":"nordvik-desktop-4.2.1.tar.gz","sha256":"xyz"}`]) {
    assert.throws(() => parseManifest(Buffer.from(bad)), ManifestError, bad);
  }
  assert.ok(isFeedFile("latest.json") && isFeedFile("latest.json.sig") && isFeedFile("nordvik-desktop-4.2.1.tar.gz"));
  for (const bad of ["../latest.json", "latest.json?x", "nordvik-desktop-4.2.1.tar.gz/x", "x.tar.gz"]) assert.ok(!isFeedFile(bad), bad);
  assert.ok(newer("4.2.1", "4.2.0") && newer("4.10.0", "4.9.9") && !newer("4.2.0", "4.2.0") && !newer("4.1.9", "4.2.0"));
});

function withDir(fn: (dir: string) => Promise<void>): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-test-"));
    try {
      await fn(dir);
    } finally {
      execFileSync("chmod", ["-R", "u+rwX", dir]);
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

/** A .tar.gz of the files, as `tar -czf … -C <folder> .` makes it. */
function tarball(dir: string, files: Record<string, string>, mode = 0o644): Buffer {
  const src = join(dir, "src");
  mkdirSync(src);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(src, name), text, { mode });
  execFileSync("tar", ["-czf", join(dir, "p.tar.gz"), "-C", src, "."]);
  return execFileSync("cat", [join(dir, "p.tar.gz")]);
}

test("install unpacks the package into a fresh stage, runs install.sh there with only PATH and HOME, and reports VERSION", withDir(async (dir) => {
  const pkg = tarball(dir, { VERSION: "4.2.1\n", "install.sh": 'echo "Installed Nordvik Desktop 4.2.1"\nenv | cut -d= -f1 | sort | tr "\\n" " "\necho\npwd\n' }, 0o444);
  const work = join(dir, "work");
  mkdirSync(work);
  const r = await install(pkg, work);
  assert.equal(r.code, 0);
  assert.equal(r.version, "4.2.1");
  const [first, env, pwd] = r.log.trimEnd().split("\n");
  assert.equal(first, "Installed Nordvik Desktop 4.2.1");
  assert.deepEqual(env!.trim().split(" ").filter((n) => n !== "PWD" && n !== "SHLVL" && n !== "_" && n !== "OLDPWD"), ["HOME", "PATH"]);
  assert.match(pwd!, /\/work\/stage$/);
  // A second install starts from a fresh stage even though the first one's files were read-only.
  const again = await install(tarball(join(dir, "work"), { "install.sh": "ls\n" }), work);
  assert.equal(again.log, "install.sh\n");
  assert.equal(again.version, undefined, "no VERSION, no version");
}));

test("install refuses a package that is not a tar.gz or has no install.sh", withDir(async (dir) => {
  await assert.rejects(install(Buffer.from("not a tarball"), dir), /could not be unpacked/);
  await assert.rejects(install(tarball(dir, { VERSION: "4.2.1\n" }), dir), /has no install\.sh/);
}));

test("install.sh is stopped at its limit with its whole process group, and its output is capped", withDir(async (dir) => {
  const stage = join(dir, "slow");
  mkdirSync(stage);
  writeFileSync(join(stage, "install.sh"), "echo started\nsleep 30 &\necho $! > bg.pid\nsleep 30\nwait\n");
  const r = await runInstallScript(stage, 1_000);
  assert.equal(r.code, null);
  assert.ok(r.ms >= 900 && r.ms < 5_000, `stopped at the limit: ${r.ms} ms`);
  assert.equal(r.log, "started\n[install.sh was stopped after 1 s.]\n");
  const bg = Number(execFileSync("cat", [join(stage, "bg.pid")]).toString());
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.throws(() => process.kill(bg, 0), "the background sleep went with the group");

  writeFileSync(join(stage, "install.sh"), "head -c 10000 /dev/zero | tr '\\0' 'x'\n");
  const big = await runInstallScript(stage, 5_000);
  assert.equal(big.code, 0);
  assert.ok(big.log.startsWith("x".repeat(LOG_CAP)), "the first 4 KiB are kept");
  assert.ok(big.log.endsWith("\n[The output is longer than 4 KiB; the rest is not kept.]\n"));
}));
