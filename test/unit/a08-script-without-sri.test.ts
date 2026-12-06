// A08 script-without-sri (R4, R10): the three CheckoutAssets, their integrity values recomputed from Fjordpay 2.4.1's
// files and SHA256SUMS, the checkout page each mode draws, the shop's cdn/ proxy (the six paths only, Host
// cdn.fjordpay.example, 64 KiB, GET only), the confirmation, and the vendor stand-in's CDN (createCdn). The browser's
// side (SRI, the skimmer's beacon, the strict CSP) is the stack and browser tiers'.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import express from "express";
import type { Collection } from "mongodb";
import type { Pool } from "mysql2/promise";
import type { Member } from "../../targets/shop/src/mongo.ts";
import { VARIANTS } from "../../targets/shop/src/variants/index.ts";
import type { ShopDeps } from "../../targets/shop/src/variants/index.ts";
import { assets as vulnerable } from "../../targets/shop/src/variants/script-without-sri/vulnerable.ts";
import { assets as naive } from "../../targets/shop/src/variants/script-without-sri/naive.ts";
import { assets as fixed } from "../../targets/shop/src/variants/script-without-sri/fixed.ts";
import { CDN_FILES, MAX_SCRIPT, luhn } from "../../targets/shop/src/variants/script-without-sri/checkout.ts";
import { DEPLOY_KEY, MAX_FILE, PATHS, createCdn, hasDeployKey } from "../../targets/services/src/vendors/cdn.ts";

const ID = "script-without-sri";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");
const VENDOR = "targets/services/vendors/fjordpay/v2/";
const sri = (path: string) => `sha384-${createHash("sha384").update(readFileSync(new URL(path, ROOT))).digest("base64")}`;
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
type Ev = Parameters<ShopDeps["trace"]>[0];

test("script-without-sri is registered in every mode", () => {
  assert.deepEqual(Object.keys(VARIANTS[ID] ?? {}), ["vulnerable", "naive", "fixed"]);
});

test("the modes' tags are R4's: Vulnerable the CDN's checkout.js bare, Naive with its integrity, Fixed the pinned copies, card-form.js first, under the strict CSP", () => {
  assert.deepEqual(vulnerable, { scripts: [{ src: "cdn/fjordpay/v2/checkout.js" }], csp: "default" });
  assert.deepEqual(naive, { scripts: [{ src: "cdn/fjordpay/v2/checkout.js", integrity: sri(`${VENDOR}checkout.js`) }], csp: "default" });
  assert.deepEqual(fixed, {
    scripts: [
      { src: "/static/vendor/fjordpay/2.4.1/card-form.js", integrity: sri(`${VENDOR}card-form.js`) },
      { src: "/static/vendor/fjordpay/2.4.1/checkout.js", integrity: sri(`${VENDOR}checkout.js`) },
    ],
    csp: "strict",
  });
});

test("SHA256SUMS pins Fjordpay 2.4.1's two files with the sha256 and the SRI value of the CDN's seed files", () => {
  const sums = read("targets/shop/vendor/SHA256SUMS");
  for (const file of ["checkout.js", "card-form.js"]) {
    const bytes = readFileSync(new URL(`${VENDOR}${file}`, ROOT));
    const block = new RegExp(`# sri: (\\S+)\\n([0-9a-f]{64}) {2}fjordpay/2\\.4\\.1/${file.replace(/\./g, "\\.")}\\n`).exec(sums);
    assert.ok(block, `${file} is pinned with an sri line`);
    assert.equal(block[1], sri(`${VENDOR}${file}`), file);
    assert.equal(block[2], createHash("sha256").update(bytes).digest("hex"), file);
  }
  const docker = read("targets/shop/Dockerfile");
  assert.match(docker, /COPY targets\/services\/vendors\/fjordpay\/v2\/checkout\.js targets\/services\/vendors\/fjordpay\/v2\/card-form\.js fjordpay\/2\.4\.1\//);
  assert.match(docker, /sha256sum -c --strict \/tmp\/SHA256SUMS/);
});

test("the attacker's genuine copy is Fjordpay's checkout.js, byte for byte", () => {
  assert.equal(read("attacker/payloads/a08/checkout.orig.js"), read(`${VENDOR}checkout.js`));
});

test("the vulnerable and naive files carry the marker and say what they trust; fixed carries none", () => {
  const dir = `targets/shop/src/variants/${ID}/`;
  assert.match(read(`${dir}vulnerable.ts`), /^\/\/ VULNERABLE ON PURPOSE: A08 script-without-sri\n/);
  assert.match(read(`${dir}naive.ts`), /^\/\/ VULNERABLE ON PURPOSE: A08 script-without-sri\n/);
  assert.doesNotMatch(read(`${dir}fixed.ts`), /VULNERABLE ON PURPOSE/);
});

test("luhn: the test card passes, a changed digit fails", () => {
  assert.equal(luhn("4111111111111111"), true);
  assert.equal(luhn("4111111111111112"), false);
});

// --- the shop's checkout and its cdn/ path, on a stand-in CDN --------------------------------------------------------

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

async function serve(mode: Mode, answer?: (url: string, res: ServerResponse) => void) {
  const seen: Seen[] = [];
  const cdn = createServer((req, res) => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers });
    if (answer) return answer(req.url ?? "", res);
    res.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "set-cookie": "x=1", "content-security-policy": "default-src 'none'" });
    res.end(`/* ${req.url} */`);
  });
  cdn.listen(0, "127.0.0.1");
  await new Promise((r) => cdn.once("listening", r));
  const previous = process.env["CDN_URL"];
  process.env["CDN_URL"] = `http://127.0.0.1:${(cdn.address() as AddressInfo).port}`;
  const events: Ev[] = [];
  const deps: ShopDeps = { db: {} as Pool, club: {} as Collection<Member>, trace: (e) => void events.push(e), variant: ID, mode };
  const app = express();
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(`/v/${ID}/${mode}`, VARIANTS[ID]![mode]!(deps));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    path: `/v/${ID}/${mode}`,
    seen,
    events,
    close() {
      server.close();
      cdn.close();
      if (previous === undefined) delete process.env["CDN_URL"];
      else process.env["CDN_URL"] = previous;
    },
  };
}

/** A request with the path exactly as written. */
function raw(port: number, path: string, method = "GET", body?: string) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const headers: Record<string, string> = body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)) };
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

const tags = (text: string) => [...text.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);

test("checkout: Erik's name and address are filled in, the card field is quiet, Pay 1 290 kr; the page script comes before each mode's Fjordpay tags", async () => {
  for (const mode of MODES) {
    const s = await serve(mode);
    try {
      const r = await raw(s.port, `${s.path}/checkout`);
      assert.equal(r.status, 200, mode);
      assert.match(r.text, /<h1>Checkout<\/h1>/);
      assert.match(r.text, /value="Erik Lund"/);
      assert.match(r.text, /<form[^>]*method="post"[^>]*data-fjordpay[^>]*autocomplete="off"|<form[^>]*data-fjordpay/);
      assert.match(r.text, /<input name="cardnumber"[^>]*autocomplete="off"[^>]*data-1p-ignore/);
      assert.match(r.text, />Pay 1 290 kr</);
      const scripts = tags(r.text).filter((t) => !t.includes("/static/frame.js"));
      assert.equal(scripts[0], '<script src="/static/a08/checkout-page.js">', mode);
      const want = { vulnerable, naive, fixed }[mode].scripts.map((sc) => (sc.integrity ? `<script src="${sc.src}" integrity="${sc.integrity}" crossorigin="anonymous" data-fjordpay>` : `<script src="${sc.src}" data-fjordpay>`));
      assert.deepEqual(scripts.slice(1), want, mode);
      const csp = String(r.headers["content-security-policy"] ?? "");
      // Vulnerable and Naive keep the shop-wide policy (frame-ancestors only, set in server.ts); Fixed sends the strict one.
      if (mode === "fixed") assert.match(csp, /script-src 'self'.*connect-src 'self'.*img-src 'self'.*frame-ancestors http:\/\/127\.0\.0\.1:8080/);
      else assert.equal(csp, "", mode);
    } finally {
      s.close();
    }
  }
});

test("the base and the sign-in's landing lead to checkout", async () => {
  const s = await serve("vulnerable");
  try {
    const r = await raw(s.port, `${s.path}/`);
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, `${s.path}/checkout`);
  } finally {
    s.close();
  }
});

test("a card that passes the check confirms the order and keeps only its last four digits; a bad one is refused", async () => {
  const s = await serve("naive");
  try {
    const ok = await raw(s.port, `${s.path}/checkout`, "POST", "name=Erik+Lund&address=Storgatan+12&cardnumber=4111+1111+1111+1111");
    assert.equal(ok.status, 200);
    assert.match(ok.text, /Order #\d+ is confirmed/);
    assert.match(ok.text, /ending 1111/);
    assert.doesNotMatch(ok.text, /4111\s?1111\s?1111/);
    assert.ok(s.events.some((e) => /checkout: order #\d+ paid by card ending 1111/.test(e.detail)), JSON.stringify(s.events));
    assert.ok(s.events.every((e) => !/4111\s?1111\s?1111/.test(e.detail)), "the trace never holds the card number");
    for (const card of ["4111 1111 1111 1112", "12", "x".repeat(30), ""]) {
      const bad = await raw(s.port, `${s.path}/checkout`, "POST", `cardnumber=${encodeURIComponent(card)}`);
      assert.equal(bad.status, 422, card);
      assert.match(bad.text, /Check the card number\./, card);
    }
  } finally {
    s.close();
  }
});

test("cdn/: the mode's two Fjordpay files only, from Host cdn.fjordpay.example, nothing passed on but the script; anything else is a 404 and never asked", async () => {
  const s = await serve("naive");
  try {
    for (const file of CDN_FILES) {
      const r = await raw(s.port, `${s.path}/cdn/fjordpay/v2/${file}`);
      assert.equal(r.status, 200, file);
      assert.equal(r.text, `/* /naive/fjordpay/v2/${file} */`);
      assert.equal(r.headers["content-type"], "text/javascript; charset=utf-8");
      assert.equal(r.headers["cache-control"], "no-store");
      assert.equal(r.headers["set-cookie"], undefined);
      assert.equal(r.headers["x-content-type-options"], "nosniff");
    }
    assert.deepEqual(s.seen.map((x) => [x.method, x.url, x.headers.host]), CDN_FILES.map((f) => ["GET", `/naive/fjordpay/v2/${f}`, "cdn.fjordpay.example"]));
    const before = s.seen.length;
    for (const path of ["cdn/fjordpay/v2/other.js", "cdn/fjordpay/v1/checkout.js", "cdn/fjordpay/v2/checkout.js?x=1/../card-form.js", "cdn/vulnerable/fjordpay/v2/checkout.js", "cdn/fjordpay/v2/%2e%2e/checkout.js", "cdn/"]) {
      const r = await raw(s.port, `${s.path}/${path}`);
      if (path.includes("?")) continue;
      assert.equal(r.status, 404, path);
    }
    const put = await raw(s.port, `${s.path}/cdn/fjordpay/v2/checkout.js`, "PUT", "x");
    assert.equal(put.status, 404, "PUT");
    assert.equal(s.seen.filter((x) => x.method !== "GET").length, 0, "only GETs reach the CDN");
    assert.ok(s.seen.length - before <= 1, "only the query-string variant may reach the CDN, for checkout.js itself");
  } finally {
    s.close();
  }
});

test("cdn/: an answer over 64 KiB, or none at all, is a 502 and the browser gets no script", async () => {
  const big = await serve("vulnerable", (_url, res) => {
    res.writeHead(200, { "content-type": "application/javascript" });
    res.end("x".repeat(MAX_SCRIPT + 1));
  });
  try {
    const r = await raw(big.port, `${big.path}/cdn/fjordpay/v2/checkout.js`);
    assert.equal(r.status, 502);
    assert.doesNotMatch(r.text, /xxxx/);
  } finally {
    big.close();
  }
  // A CDN that keeps sending a byte now and then is never idle, but the whole fetch has the same 3 s bound.
  const drip = await serve("vulnerable", (_url, res) => {
    res.writeHead(200, { "content-type": "application/javascript" });
    const t = setInterval(() => res.write("/"), 200);
    res.on("close", () => clearInterval(t));
  });
  try {
    const started = Date.now();
    const r = await raw(drip.port, `${drip.path}/cdn/fjordpay/v2/checkout.js`);
    assert.equal(r.status, 502);
    assert.ok(Date.now() - started < 4_500, `stopped at the bound: ${Date.now() - started} ms`);
    assert.ok(drip.events.some((e) => e.detail?.endsWith("→ timed out")), JSON.stringify(drip.events));
  } finally {
    drip.close();
  }
  const previous = process.env["CDN_URL"];
  const s = await serve("vulnerable");
  try {
    process.env["CDN_URL"] = "http://127.0.0.1:9";
    const r = await raw(s.port, `${s.path}/cdn/fjordpay/v2/checkout.js`);
    assert.equal(r.status, 502);
  } finally {
    s.close();
    if (previous === undefined) delete process.env["CDN_URL"];
    else process.env["CDN_URL"] = previous;
  }
});

// --- the vendor stand-in's CDN ----------------------------------------------------------------------------------------

async function cdnServer() {
  const cdn = createCdn(new URL(VENDOR, ROOT));
  const app = express();
  app.use(cdn.router);
  app.use((_req, res) => void res.status(404).send("Not found"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, path: string, body?: Buffer | string, auth?: string) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, ...(body === undefined ? {} : { body: typeof body === "string" ? body : new Uint8Array(body) }), headers: auth ? { authorization: auth } : {} });
    return { status: r.status, text: await r.text(), type: r.headers.get("content-type") };
  };
  return { cdn, call, close: () => server.close() };
}

test("createCdn: the six paths serve Fjordpay 2.4.1; a PUT with the deploy key replaces one path only; reset puts them back", async () => {
  const s = await cdnServer();
  const key = `Bearer ${DEPLOY_KEY}`;
  try {
    assert.equal(PATHS.length, 6);
    for (const p of PATHS) {
      const r = await s.call("GET", p);
      assert.equal(r.status, 200, p);
      assert.equal(r.type, "application/javascript; charset=utf-8");
      assert.equal(r.text, read(`${VENDOR}${p.split("/").at(-1)}`), p);
    }
    const put = await s.call("PUT", "/naive/fjordpay/v2/card-form.js", "/* swapped */", key);
    assert.equal(put.status, 201);
    assert.deepEqual(JSON.parse(put.text), { uploaded: "/naive/fjordpay/v2/card-form.js", bytes: 13 });
    assert.equal((await s.call("GET", "/naive/fjordpay/v2/card-form.js")).text, "/* swapped */");
    assert.equal((await s.call("GET", "/vulnerable/fjordpay/v2/card-form.js")).text, read(`${VENDOR}card-form.js`));
    s.cdn.reset();
    assert.equal((await s.call("GET", "/naive/fjordpay/v2/card-form.js")).text, read(`${VENDOR}card-form.js`));
  } finally {
    s.close();
  }
});

test("createCdn with uploaders: a PUT from any other address is a 403 before the key is looked at, and changes nothing", async () => {
  const key = `Bearer ${DEPLOY_KEY}`;
  for (const [uploaders, want] of [[new Set(["10.68.0.20"]), 403], [new Set(["127.0.0.1"]), 201]] as const) {
    const cdn = createCdn(new URL(VENDOR, ROOT), { uploaders });
    const app = express();
    app.use(cdn.router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/vulnerable/fjordpay/v2/checkout.js`;
      const r = await fetch(url, { method: "PUT", body: "/* swapped */", headers: { authorization: key } });
      assert.equal(r.status, want, [...uploaders].join());
      if (want === 403) {
        assert.deepEqual(await r.json(), { error: "uploads are accepted from Fjordpay's deploy host only" });
        assert.equal(await (await fetch(url)).text(), read(`${VENDOR}checkout.js`));
      }
    } finally {
      server.close();
    }
  }
});

test("createCdn refuses a PUT without the key or with another one, to any other path, over 64 KiB, or empty", async () => {
  const s = await cdnServer();
  const key = `Bearer ${DEPLOY_KEY}`;
  try {
    for (const auth of [undefined, "Bearer DEMO-OTHER-KEY", `bearer ${DEPLOY_KEY}`, `Bearer ${DEPLOY_KEY}x`, DEPLOY_KEY]) {
      const r = await s.call("PUT", "/vulnerable/fjordpay/v2/checkout.js", "x", auth);
      assert.equal(r.status, 401, String(auth));
    }
    for (const path of ["/vulnerable/fjordpay/v2/other.js", "/fjordpay/v2/checkout.js", "/vulnerable/fjordpay/v3/checkout.js", "/Vulnerable/fjordpay/v2/checkout.js", "/vulnerable/fjordpay/v2/checkout.js/"]) {
      assert.equal((await s.call("PUT", path, "x", key)).status, 404, path);
    }
    assert.equal((await s.call("PUT", "/vulnerable/fjordpay/v2/checkout.js", Buffer.alloc(MAX_FILE + 1, 0x61), key)).status, 413);
    assert.equal((await s.call("PUT", "/vulnerable/fjordpay/v2/checkout.js", Buffer.alloc(MAX_FILE, 0x61), key)).status, 201);
    assert.equal((await s.call("PUT", "/vulnerable/fjordpay/v2/checkout.js", "", key)).status, 400);
    assert.equal((await s.call("DELETE", "/vulnerable/fjordpay/v2/checkout.js", undefined, key)).status, 405);
    assert.equal(hasDeployKey(undefined), false);
  } finally {
    s.close();
  }
});
