import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { promisify } from "node:util";
import { a10Base, a10SignIn, closeTraceCursors, compose, demoFences, inAttacker, postForm, resetA10, standInCount, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// ssrf-file-read: the logo import hands any URL to curl, and curl speaks file://. Vulnerable shows
// /etc/passwd and the worker's environment (the fake Ledgerly key). Naive checks that the link ends in an
// image extension; "#.png" satisfies it and curl drops the fragment. Fixed is the shared allowlist fetch:
// file: is refused by the scheme check before any I/O, and the Fjallgear logo still saves.

const ID = "ssrf-file-read";
const LESSON = "A10/local-files/file-scheme.md";
const PASSWD = "file:///etc/passwd";
const ENVIRON = "file:///proc/self/environ";
const ENVIRON_PNG = `${ENVIRON}#.png`;
const UPPER = "FILE:///etc/passwd";
const LOGO = "http://www.fjallgear.example/img/logo.png";
const KEY_LINE = "LEDGERLY_API_KEY=DEMO-LEDGERLY-API-KEY-NOT-REAL"; // secret-scan:allow
const NAIVE_REFUSAL = "Logos must be PNG, JPEG or GIF files.";
const ALLOWLIST_REFUSAL = "We import logos from www.fjallgear.example and www.ledgerly.example.";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const run = promisify(execFile);

beforeEach(resetA10);
afterEach(closeTraceCursors);

/** Anna imports a logo from `link` on `mode`'s Company logo page. */
async function importLogo(mode: Mode, link: string): Promise<PageResult> {
  const base = a10Base(ID, mode);
  const cookie = await a10SignIn(base);
  const r = await postForm(`${base}/account/logo`, { logo: link }, cookie);
  assert.equal(r.status, 200, r.text.slice(0, 300));
  return r;
}

/** The text of the not-an-image box's `<pre>`, un-escaped. */
function shown(r: PageResult): string {
  const m = /<pre class="body">([\s\S]*?)<\/pre>/.exec(r.text);
  assert.ok(m, r.text.slice(0, 800));
  return m[1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'").replace(/&amp;/g, "&");
}

async function fences(): Promise<Record<Mode, string[]>> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 11, f.join("\n"));
  const out = { vulnerable: f.slice(0, 3), naive: f.slice(3, 6), fixed: f.slice(6, 11) };
  for (const mode of MODES) {
    for (const fence of out[mode]) {
      assert.ok(fence.includes(`/v/${ID}/${mode}/`), `${mode}: ${fence}`);
      for (const other of MODES) if (other !== mode) assert.ok(!fence.includes(`/${other}/`) && !fence.includes(`~/${other}.jar`), `${mode}: ${fence}`);
    }
    assert.ok(out[mode][0]!.includes(`-c ~/${mode}.jar`), out[mode][0]);
  }
  return out;
}

async function runFences(lines: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const line of lines) {
    const r = await inAttacker([line]);
    assert.equal(r.code, 0, `${line}\n${r.stdout}${r.stderr}`);
    out.push(r.stdout.trim());
  }
  return out;
}

test("the lesson's victim fences are Anna's sign-in, then the links the Demo pastes", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), ["anna.berg", "midsommar-pole-7", PASSWD, ENVIRON, "anna.berg", "midsommar-pole-7", ENVIRON, ENVIRON_PNG, "anna.berg", "midsommar-pole-7", PASSWD, ENVIRON_PNG, UPPER, LOGO]);
});

test("vulnerable: /etc/passwd and the worker's environment, with the key inside the 2 KB shown", async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const passwd = await importLogo("vulnerable", PASSWD);
  assert.match(passwd.text, /That link is not an image \(unknown, \d+ bytes\)\./);
  assert.ok(shown(passwd).includes("root:x:0:0:root"), passwd.text.slice(0, 800));
  const line = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch");
  assert.match(String(line["detail"]), /^fetch worker \(its own files\): curl GET file:\/\/\/etc\/passwd → /);
  const text = shown(await importLogo("vulnerable", ENVIRON));
  assert.ok(text.includes(KEY_LINE), text);
  assert.ok(text.includes("·"), "the NULs are shown as middle dots");
  assert.ok(!text.includes("\u0000"));
});

test("vulnerable: a real logo still saves (the feature works)", async () => {
  assert.ok((await importLogo("vulnerable", LOGO)).text.includes("Logo saved."));
});

test("naive: the environment is refused as not an image; the fragment gets it through", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  const refused = await importLogo("naive", ENVIRON);
  assert.ok(refused.text.includes(NAIVE_REFUSAL));
  assert.ok(!refused.text.includes("LEDGERLY_API_KEY"));
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "naive filter: the link does not end in an image extension → refused");
  const bypass = await importLogo("naive", ENVIRON_PNG);
  assert.ok(shown(bypass).includes(KEY_LINE), bypass.text.slice(0, 800));
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "naive filter: the link ends in an image extension → allowed");
  assert.ok(shown(await importLogo("naive", `${PASSWD}#.png`)).includes("root:x:0:0:root"));
});

test("fixed: file: in every spelling is refused by the scheme check, no file is opened, nothing is requested", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const before = [await standInCount("ops"), await standInCount("metadata"), await standInCount("partner")];
  for (const link of [PASSWD, UPPER, ENVIRON, ENVIRON_PNG, "file://localhost/etc/passwd", "File:///etc/passwd"]) {
    const r = await importLogo("fixed", link);
    assert.ok(r.text.includes(ALLOWLIST_REFUSAL), `${link}: ${r.text.slice(0, 400)}`);
    assert.ok(!r.text.includes("root:x") && !r.text.includes("LEDGERLY") && !r.text.includes("etc/passwd"), link);
  }
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: the scheme file: is not allowed → refused");
  assert.deepEqual([await standInCount("ops"), await standInCount("metadata"), await standInCount("partner")], before);
});

test("fixed: the Fjallgear logo is saved and served back as image/png", async () => {
  const base = a10Base(ID, "fixed");
  const cookie = await a10SignIn(base);
  const saved = await postForm(`${base}/account/logo`, { logo: LOGO }, cookie);
  assert.ok(saved.text.includes("Logo saved."), saved.text.slice(0, 500));
  const img = await fetch(`${base}/account/logo/image`, { headers: { cookie } });
  assert.equal(img.headers.get("content-type"), "image/png");
});

test("the environment shown holds nothing real: names from the compose file or the image, secret-like values DEMO-…-NOT-REAL", async () => {
  // The names the worker's environment may have: the compose file's, the image's own ENV, and what Docker and the shell add.
  const file = readFileSync(new URL("../../docker-compose.yml", import.meta.url), "utf8");
  const block = /\n {2}fetcher:\n([\s\S]*?)\n {2}attacker:/.exec(file)![1]!;
  const envBlock = /\n {4}environment:\n((?: {6}.*\n?)+)/.exec(block)![1]!;
  const composeNames = [...envBlock.matchAll(/^ {6}([A-Z_][A-Z0-9_]*):/gm)].map((m) => m[1]!);
  assert.ok(composeNames.includes("LEDGERLY_API_KEY"), composeNames.join());
  const id = (await compose("ps", "-q", "fetcher")).stdout.trim();
  const insp = JSON.parse((await run("docker", ["inspect", id])).stdout)[0];
  assert.deepEqual(insp.HostConfig.Binds ?? [], [], "no bind mounts");
  assert.deepEqual(insp.Mounts.filter((m: { Type: string }) => m.Type !== "tmpfs"), [], "no mounts but tmpfs");
  const image = JSON.parse((await run("docker", ["image", "inspect", insp.Image])).stdout)[0];
  const imageNames = (image.Config.Env as string[]).map((e) => e.split("=")[0]!);
  const allowed = new Set([...composeNames, ...imageNames, "HOSTNAME", "HOME", "PWD"]);

  const text = shown(await importLogo("vulnerable", ENVIRON));
  const entries = text.split("·").filter(Boolean);
  assert.ok(entries.length >= 5, text);
  for (const entry of entries) {
    const [name, ...rest] = entry.split("=");
    assert.ok(allowed.has(name!), `${name} is not a compose or image name`);
    if (/KEY|TOKEN|SECRET|PASS|CREDENTIAL/i.test(name!)) assert.match(rest.join("="), /^DEMO-[A-Z0-9-]+-NOT-REAL$/, name);
  }
  assert.ok(!text.includes("/Users/") && !text.includes(userInfo().username), "nothing from the host user");
  // /etc/resolv.conf is the other file a presenter may open: no search domain, and the only resolver is Docker's own.
  // (Docker's comment lines can name the host's DNS servers on Linux: docs/backlog.md, A10 leftovers.)
  const resolv = shown(await importLogo("vulnerable", "file:///etc/resolv.conf")).split("\n");
  const live = resolv.filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));
  assert.ok(!live.some((l) => /^\s*(search|domain)\b/.test(l)), live.join("\n"));
  assert.deepEqual(live.filter((l) => /^\s*nameserver\b/.test(l)).map((l) => l.trim().split(/\s+/)[1]), ["127.0.0.11"], live.join("\n"));
  // The container's own environment, under the same rule.
  const whole = (await compose("exec", "-T", "fetcher", "sh", "-c", "tr '\\0' '\\n' < /proc/self/environ")).stdout.split("\n").filter(Boolean);
  for (const entry of whole) assert.ok(allowed.has(entry.split("=")[0]!), entry);
});

test("the lesson's attacker fences: passwd and the key on Vulnerable, the refusal and the fragment on Naive, the allowlist on Fixed", async () => {
  const f = await fences();
  const [vLogin, vPasswd, vKey] = await runFences(f.vulnerable);
  assert.equal(vLogin, `303 -> http://portal:3000/v/${ID}/vulnerable/account/logo`);
  assert.equal(vPasswd, "root:x:0:0:root");
  assert.equal(vKey, KEY_LINE);
  const [nLogin, nRefused, nBypass] = await runFences(f.naive);
  assert.equal(nLogin, `303 -> http://portal:3000/v/${ID}/naive/account/logo`);
  assert.equal(nRefused, NAIVE_REFUSAL);
  assert.equal(nBypass, KEY_LINE);
  const [fLogin, fPasswd, fUpper, fEnv, fLogo] = await runFences(f.fixed);
  assert.equal(fLogin, `303 -> http://portal:3000/v/${ID}/fixed/account/logo`);
  assert.deepEqual([fPasswd, fUpper, fEnv], [ALLOWLIST_REFUSAL, ALLOWLIST_REFUSAL, ALLOWLIST_REFUSAL]);
  assert.equal(fLogo, "Logo saved.");
});
