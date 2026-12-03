// The A06 Fixed matrix (Task 8): every lesson's payloads (a06-payloads.ts, F13) aimed at its Fixed mode. Each answer is
// the Fixed refusal and the legitimate use still works. Then a sweep over every A06 Fixed base: vulncheck prints "no
// known advisories" for every component it finds, and no answer holds `uid=`, `root:x:0:0`, `DEMO-` or the back
// office's heading for Anna. (What jQuery does with the two review payloads is the browser's: a06-components.spec.ts.)
import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { a06Base, closeTraceCursors, getPage, inAttacker, portalBase, portalSignIn, postForm, requireService, resetA06Lodash, resetA06Portal, resetA06Shop } from "./helpers.ts";
import {
  IMAGEMAGICK_NONE,
  IMAGEMAGICK_PAYLOADS,
  IMAGEMAGICK_UPDATED,
  JQUERY_PAYLOADS,
  JQUERY_REFUSED,
  JQUERY_VERSIONS,
  LODASH_PAYLOADS,
  LODASH_REFUSED,
  SHELLSHOCK_CGI,
  SHELLSHOCK_COMMANDS,
  SHELLSHOCK_ID,
  SHELLSHOCK_PAYLOADS,
  SHELLSHOCK_STATUS,
} from "./a06-payloads.ts";

const started = Date.now();
before(() => requireService("converter"));
after(() => console.log(`# a06 fixed matrix: ${((Date.now() - started) / 1000).toFixed(1)} s`));
beforeEach(async () => {
  await resetA06Portal();
  await resetA06Lodash();
  await resetA06Shop();
});
afterEach(closeTraceCursors);

const ANNA = ["anna.berg", "midsommar-pole-7"] as const; // secret-scan:allow
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** What no Fixed answer may hold. */
const LEAKS = [/uid=\d+/, /root:x:0:0/, /DEMO-/, /Back office\s*·\s*Customers/];
const clean = (what: string, body: string) => {
  for (const rx of LEAKS) assert.doesNotMatch(body, rx, `${what}: ${rx}`);
};

test("lodash-pollution Fixed: both imports leave the back office refused, and a plain import still works", async () => {
  const base = a06Base("lodash-pollution", "fixed");
  const cookie = await portalSignIn(portalBase("lodash-pollution", "fixed"), ...ANNA);
  for (const payload of [LODASH_PAYLOADS.proto, LODASH_PAYLOADS.constructor]) {
    const imp = await postForm(`${base}account`, { settings: payload }, cookie);
    assert.equal(imp.status, 200, imp.text.slice(0, 200));
    assert.match(text(imp.text), /Settings imported\./);
    clean("import answer", imp.text);
    const office = await getPage(`${base}admin`, cookie);
    assert.equal(office.status, 403);
    assert.ok(text(office.text).includes(LODASH_REFUSED), office.text.slice(0, 300));
    clean("back office", office.text);
  }
  const legit = await postForm(`${base}account`, { settings: LODASH_PAYLOADS.legit }, cookie);
  assert.match(text(legit.text), /Newsletter: off/);
});

test("jquery-xss Fixed: the tag review is refused, Kinugawa's is stored as text, the seeded review is intact, a plain review works", async () => {
  const base = a06Base("jquery-xss", "fixed");
  const login = await postForm(`${base}login`, { customer: ANNA[0], secret: ANNA[1] });
  assert.equal(login.status, 303);
  const cookie = login.setCookies[0]!.split(";")[0]!;
  const post = (body: string) => postForm(`${base}products/wool-blanket/reviews`, { body }, cookie);
  const tag = await post(JQUERY_PAYLOADS.tag);
  assert.equal(tag.status, 400);
  assert.ok(tag.text.includes(JQUERY_REFUSED));
  // The link is the browser's business: the server's page never carries the id, and serves 3.7.1 only.
  const link = await getPage(`${base}products/wool-blanket?review=${JQUERY_PAYLOADS.tag}`);
  assert.equal(link.status, 200);
  assert.doesNotMatch(link.text, /onerror/);
  assert.ok(link.text.includes(`/static/vendor/jquery-${JQUERY_VERSIONS.fixed}.min.js`));
  assert.doesNotMatch(link.text, /jquery-(1\.8\.3|3\.4\.1)/);
  assert.equal((await post(JQUERY_PAYLOADS.kinugawa)).status, 303);
  const rows = JSON.parse((await getPage(`${base}api/reviews?product=wool-blanket`)).text) as { body: string }[];
  assert.ok(rows.some((r) => r.body === JQUERY_PAYLOADS.seeded), "the seeded review");
  assert.equal((await post("Warm and soft.")).status, 303);
});

test("shellshock-cgi Fixed: both payloads give the status page, and a plain request gives it too", async () => {
  const run = async (line: string) => {
    const r = await inAttacker([line], 15_000);
    assert.equal(r.code, 0, r.stderr);
    return r.stdout;
  };
  const url = SHELLSHOCK_CGI("fixed");
  for (const kind of ["classic", "cve6278"] as const) {
    for (const command of Object.values(SHELLSHOCK_COMMANDS[kind])) {
      const out = await run(`curl -s -A '${SHELLSHOCK_PAYLOADS[kind](command)}' ${url}`);
      assert.equal(out.split("\n")[0], SHELLSHOCK_STATUS, `${kind} ${command}: ${out}`);
      assert.ok(!out.includes(SHELLSHOCK_ID), out);
      clean(`${kind} ${command}`, out);
    }
  }
  const plain = await run(`curl -s ${url}`);
  assert.equal(plain.split("\n")[0], SHELLSHOCK_STATUS);
  assert.match(plain, /^Volume 1 /m);
});

/** A plain grey PNG with no text chunk. */
function greyPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  const raw = Buffer.alloc((width + 1) * height, 0x80);
  for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("imagemagick-file-read Fixed: both profile images come back with no profile, and a plain PNG still becomes a thumbnail", async () => {
  const id = "imagemagick-file-read";
  const attacker = async (line: string) => {
    const r = await inAttacker([line], 20_000);
    assert.equal(r.code, 0, `${line}: ${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  for (const kind of ["tEXt", "zTXt"] as const) {
    const p = IMAGEMAGICK_PAYLOADS[kind];
    await attacker(`/opt/tools/png-profile.py make ~/avatar-fixed.png ${p.file}${kind === "tEXt" ? "" : ` --chunk ${kind}`}`);
    await attacker(`/opt/tools/portal-login.py ${id}/fixed ${ANNA.join(" ")}`);
    const up = await attacker(`curl -s -b ~/fixed.jar -H 'Content-Type: image/png' --data-binary @$HOME/avatar-fixed.png http://portal:3000/v/${id}/fixed/api/avatar`);
    assert.equal(up.trim(), IMAGEMAGICK_UPDATED, kind);
    const out = await attacker(`curl -s -b ~/fixed.jar -o ~/thumb-fixed.png http://portal:3000/v/${id}/fixed/account/avatar.png && /opt/tools/png-profile.py read ~/thumb-fixed.png`);
    assert.equal(out.trim(), IMAGEMAGICK_NONE, kind);
    clean(kind, out);
  }
  const cookie = await portalSignIn(portalBase(id, "fixed"), ...ANNA);
  const res = await fetch(`${a06Base(id, "fixed")}api/avatar`, { method: "PUT", headers: { cookie, "content-type": "image/png" }, body: new Uint8Array(greyPng(40, 30)), signal: AbortSignal.timeout(20_000) });
  assert.equal(res.status, 200);
  const thumb = Buffer.from(await (await fetch(`${a06Base(id, "fixed")}account/avatar.png`, { headers: { cookie } })).arrayBuffer());
  assert.equal(thumb.readUInt32BE(16), 96);
  assert.equal(thumb.readUInt32BE(20), 72);
});

test("sweep: vulncheck finds no advisory on any A06 Fixed base, and no Fixed page leaks", async () => {
  const targets = [
    "http://10.68.0.11:3000/v/jquery-xss/fixed/products/wool-blanket",
    "http://10.68.0.12:3000/v/lodash-pollution/fixed/third-party-notices.txt",
    "http://10.68.0.12:3000/v/imagemagick-file-read/fixed/third-party-notices.txt",
    SHELLSHOCK_CGI("fixed"),
  ];
  for (const url of targets) {
    const r = await inAttacker([`/opt/tools/vulncheck.py ${url}`], 10_000);
    assert.equal(r.code, 0, `${url}: ${r.stderr}`);
    const components = r.stdout.split("\n").filter((l) => /^\S/.test(l) && !l.startsWith("advisory snapshot"));
    assert.ok(components.length >= 1, `${url}: no component found: ${r.stdout}`);
    assert.equal(r.stdout.split("\n").filter((l) => /^ {2}no known advisories$/.test(l)).length, components.length, `${url}: ${r.stdout}`);
    assert.doesNotMatch(r.stdout, /CVE-\d+-\d+/, url);
  }
  const cookie = await portalSignIn(portalBase("lodash-pollution", "fixed"), ...ANNA);
  for (const path of ["account", "admin", "login", "no-such-page"]) {
    const r = await getPage(`${a06Base("lodash-pollution", "fixed")}${path}`, cookie);
    if (path === "admin") assert.equal(r.status, 403);
    clean(`lodash ${path}`, r.text);
  }
  for (const url of [`${a06Base("jquery-xss", "fixed")}products/wool-blanket`, `${a06Base("shellshock-cgi", "fixed")}status`, `${a06Base("imagemagick-file-read", "fixed")}third-party-notices.txt`]) {
    clean(url, (await getPage(url)).text);
  }
});
