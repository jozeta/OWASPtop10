import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a10Base, a10SignIn, closeTraceCursors, compose, demoFences, inAttacker, postForm, resetA10, standInCount, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// ssrf-cloud-metadata: the portal's logo import is fetched by the worker, which runs on the cloud instance
// whose metadata service answers at 169.254.169.254. Vulnerable fetches any address and shows a
// non-image's text, so the role name and then its fake credentials appear on the logo page. Naive refuses
// the address string; the service's second name, instance-data, gets through. Fixed allows two sites,
// refuses everything else before any request (the metadata service's request count stays put) and still
// saves the Ledgerly logo, served back as image/png.

const ID = "ssrf-cloud-metadata";
const LESSON = "A10/cloud-metadata/logo-import.md";
const ROLES = "http://169.254.169.254/latest/meta-data/iam/security-credentials/";
const CREDS = `${ROLES}nordvik-fetch-worker`;
const CREDS_BY_NAME = "http://instance-data/latest/meta-data/iam/security-credentials/nordvik-fetch-worker";
const LOGO = "http://www.ledgerly.example/logo.png";
const KEY = "DEMO-ACCESS-KEY-NOT-REAL"; // secret-scan:allow
const ADDRESS_REFUSAL = "That address is not allowed.";
const ALLOWLIST_REFUSAL = "We import logos from www.fjallgear.example and www.ledgerly.example.";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];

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

/** The lesson's attacker fences, per mode: the sign-in, then one fence per address. */
async function fences(): Promise<Record<Mode, string[]>> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 12, f.join("\n"));
  const out = { vulnerable: f.slice(0, 3), naive: f.slice(3, 6), fixed: f.slice(6, 12) };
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

test("the lesson's victim fences are Anna's sign-in, then the addresses the Demo pastes", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), ["anna.berg", "midsommar-pole-7", ROLES, CREDS, "anna.berg", "midsommar-pole-7", CREDS, CREDS_BY_NAME, "anna.berg", "midsommar-pole-7", ROLES, CREDS, CREDS_BY_NAME, LOGO]);
});

test("instance-data resolves, from the worker, to the metadata service's address (the imds alias)", async () => {
  const r = await compose("exec", "-T", "fetcher", "node", "-e", "require('node:dns').promises.lookup('instance-data',{all:true}).then(a=>console.log(JSON.stringify(a.map(x=>x.address))),e=>{console.error(e.message);process.exit(1)})");
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim()), ["169.254.169.254"]);
});

test("vulnerable: the role name, then the keys", async () => {
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const roles = await importLogo("vulnerable", ROLES);
  assert.match(roles.text, /That link is not an image \(text\/plain, \d+ bytes\)\./);
  assert.ok(roles.text.includes("nordvik-fetch-worker"), roles.text.slice(0, 800));
  const line = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "fetch");
  assert.match(String(line["detail"]), /^fetch worker → 169\.254\.169\.254:80 \(imds\): curl GET http:\/\/169\.254\.169\.254\/latest\/meta-data\/iam\/security-credentials\/ → 200 text\/plain/);
  const creds = await importLogo("vulnerable", CREDS);
  assert.ok(creds.text.includes(KEY), creds.text.slice(0, 800));
  assert.ok(creds.text.includes("DEMO-SECRET-KEY-NOT-REAL") && creds.text.includes("DEMO-SESSION-TOKEN-NOT-REAL"), "the whole credentials JSON fits the 2 KB shown"); // secret-scan:allow
});

test("vulnerable: a real logo still saves (the feature works)", async () => {
  const r = await importLogo("vulnerable", LOGO);
  assert.ok(r.text.includes("Logo saved."), r.text.slice(0, 500));
});

test("naive: the address string is refused, instance-data is not", async () => {
  const trace = await traceCursor(ID, "portal", "naive");
  const refused = await importLogo("naive", CREDS);
  assert.ok(refused.text.includes(ADDRESS_REFUSAL));
  assert.ok(!refused.text.includes(KEY));
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "naive filter: the link contains 169.254.169.254 → refused");
  const bypass = await importLogo("naive", CREDS_BY_NAME);
  assert.ok(bypass.text.includes(KEY), bypass.text.slice(0, 800));
  await trace.next((e) => e["mode"] === "naive" && e["detail"] === "naive filter: the link does not contain 169.254.169.254 → allowed");
});

test("fixed: all refused, no request at the metadata service", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const before = await standInCount("metadata");
  for (const link of [ROLES, CREDS, CREDS_BY_NAME, "HTTP://INSTANCE-DATA/latest/meta-data/", "http://2852039166/", "http://0xa9fea9fe/", "http://[::ffff:169.254.169.254]/", "http://www.ledgerly.example@169.254.169.254/", "http://www.ledgerly.example:8080/logo.png", "file:///etc/passwd", "gopher://169.254.169.254:80/_x", "not a url"]) {
    const r = await importLogo("fixed", link);
    assert.ok(r.text.includes(ALLOWLIST_REFUSAL), `${link}: ${r.text.slice(0, 400)}`);
    assert.ok(!r.text.includes(KEY) && !r.text.includes("nordvik-fetch-worker"), link);
    assert.ok(!r.text.includes("169.254") && !r.text.includes("instance-data"), `the refusal does not echo the link: ${link}`);
  }
  // A redirect from an allowed site to the metadata service is refused at that hop, before any request.
  const hop = await importLogo("fixed", `http://www.fjallgear.example/out?url=${encodeURIComponent(CREDS)}`);
  assert.ok(hop.text.includes(ALLOWLIST_REFUSAL), hop.text.slice(0, 400));
  assert.equal(await standInCount("metadata"), before, "the metadata service saw no request");
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: 169.254.169.254 is not an allowed host → refused");
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: instance-data is not an allowed host → refused");
});

test("fixed: the Ledgerly logo is saved and served back as image/png", async () => {
  const trace = await traceCursor(ID, "portal", "fixed");
  const base = a10Base(ID, "fixed");
  const cookie = await a10SignIn(base);
  const saved = await postForm(`${base}/account/logo`, { logo: LOGO }, cookie);
  assert.ok(saved.text.includes("Logo saved."), saved.text.slice(0, 500));
  await trace.next((e) => e["mode"] === "fixed" && e["detail"] === "fixed: www.ledgerly.example → 198.51.100.80 (pinned)");
  const img = await fetch(`${base}/account/logo/image`, { headers: { cookie } });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal(img.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual([...new Uint8Array(await img.arrayBuffer()).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test("fixed: a page on an allowed site that is not an image is refused without its text", async () => {
  const r = await importLogo("fixed", "http://www.fjallgear.example/forum/winter-boots");
  assert.ok(r.text.includes("That link did not give us a PNG, JPEG or GIF image."), r.text.slice(0, 500));
  assert.ok(!r.text.includes("Abisko"), "nothing of the fetched page");
});

test("the lesson's attacker fences: the keys on Vulnerable, the refusal and the bypass on Naive, the allowlist on Fixed", async () => {
  const f = await fences();
  const [vLogin, vRole, vKey] = await runFences(f.vulnerable);
  assert.equal(vLogin, `303 -> http://portal:3000/v/${ID}/vulnerable/account/logo`);
  assert.equal(vRole, "nordvik-fetch-worker");
  assert.equal(vKey, KEY);

  const [nLogin, nRefused, nBypass] = await runFences(f.naive);
  assert.equal(nLogin, `303 -> http://portal:3000/v/${ID}/naive/account/logo`);
  assert.equal(nRefused, ADDRESS_REFUSAL);
  assert.equal(nBypass, KEY);

  const before = await standInCount("metadata");
  const [fLogin, fRoles, fCreds, fName, fLogo, fType] = await runFences(f.fixed);
  assert.equal(fLogin, `303 -> http://portal:3000/v/${ID}/fixed/account/logo`);
  assert.deepEqual([fRoles, fCreds, fName], [ALLOWLIST_REFUSAL, ALLOWLIST_REFUSAL, ALLOWLIST_REFUSAL]);
  assert.equal(fLogo, "Logo saved.");
  assert.equal(fType, "image/png");
  assert.equal(await standInCount("metadata"), before, "the Fixed fences sent nothing to the metadata service");
});
