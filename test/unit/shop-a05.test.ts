import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Collection } from "mongodb";
import type { Pool } from "mysql2/promise";
import type { Tracer } from "../../packages/trace/src/client.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import type { Member } from "../../targets/shop/src/mongo.ts";
import { VARIANTS } from "../../targets/shop/src/variants/index.ts";
import type { ShopDeps } from "../../targets/shop/src/variants/index.ts";
import { policy as vulnerablePolicy } from "../../targets/shop/src/variants/debug-switch-user/vulnerable.ts";
import { policy as naivePolicy } from "../../targets/shop/src/variants/debug-switch-user/naive.ts";
import { policy as fixedPolicy } from "../../targets/shop/src/variants/debug-switch-user/fixed.ts";

// A05 debug-switch-user: the shop's developer toolbar (the strip, the profiler at `_debug/` and the switch-user
// listener) against a stand-in database, mounted as server.ts mounts a mode.

type Ev = Parameters<Tracer>[0];
const ID = "debug-switch-user";
const PASSWORDS: Record<string, string> = { "anna.berg": "midsommar-pole-7", admin: "nordvik-admin-demo-only" }; // secret-scan:allow
const USERS = [
  { id: 1, username: "admin", role: "admin" },
  { id: 2, username: "erik.lund", role: "customer" },
  { id: 3, username: "anna.berg", role: "customer" },
  { id: 4, username: "sofia.nyman", role: "customer" },
  { id: 5, username: "lars.holm", role: "customer" },
  { id: 6, username: "maja.ek", role: "customer" },
  { id: 7, username: "nils.strand", role: "customer" },
  { id: 8, username: "ida.sund", role: "customer" },
];

/** The shop's database as far as these pages ask it: sign-in, the user lookup, account, admin and the profiler. */
const db = {
  async execute(sql: string, params: unknown[]) {
    if (sql.includes("password_hash = MD5(?)")) {
      const [name, secret] = params as string[];
      return [PASSWORDS[name!] === secret ? USERS.filter((u) => u.username === name) : []];
    }
    if (sql.startsWith("SELECT id, username, role FROM users WHERE username = ?")) return [USERS.filter((u) => u.username === params[0])];
    if (sql.includes("FROM orders o")) return [[]];
    throw new Error(`unexpected execute: ${sql}`);
  },
  async query(sql: string) {
    if (sql.includes("COALESCE(SUM(total_sek), 0) AS revenue")) return [[{ revenue: 0, orders: 0, customers: 7, open: 0 }]];
    if (sql.includes("FROM orders o")) return [[]];
    if (sql.startsWith("SELECT id, name, price_sek, description FROM products")) return [[{ id: 9, name: "Wool throw", price_sek: 899, description: "Warm" }]];
    if (sql === "SELECT VERSION() AS version") return [[{ version: "8.4.3" }]];
    if (sql === "SELECT username, role FROM users ORDER BY id LIMIT 8") return [USERS.map(({ username, role }) => ({ username, role }))];
    throw new Error(`unexpected query: ${sql}`);
  },
} as unknown as Pool;

async function serve(mode: Mode): Promise<{ base: string; events: Ev[]; close: () => void }> {
  const events: Ev[] = [];
  const deps: ShopDeps = { db, club: {} as Collection<Member>, trace: (e) => void events.push(e), variant: ID, mode };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(`/v/${ID}/${mode}`, VARIANTS[ID]![mode]!(deps));
  // As server.ts: an address no route answered.
  app.use((_req, res) => void res.status(404).type("text").send("Not found"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}/v/${ID}/${mode}`, events, close: () => server.close() };
}

type Page = { status: number; text: string; location: string; cookie: string; setCookie: string };
async function get(url: string, cookie = ""): Promise<Page> {
  const r = await fetch(url, { redirect: "manual", headers: cookie ? { cookie } : {} });
  const setCookie = r.headers.getSetCookie()[0] ?? "";
  return { status: r.status, text: await r.text(), location: r.headers.get("location") ?? "", cookie: setCookie.split(";")[0] ?? "", setCookie };
}
async function signIn(base: string, user: string): Promise<string> {
  const r = await fetch(`${base}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ customer: user, secret: PASSWORDS[user]! }) });
  assert.equal(r.status, 303);
  return r.headers.getSetCookie()[0]!.split(";")[0]!;
}

const STRIP = /<aside class="dev-toolbar" aria-label="Developer toolbar">Dev toolbar · 200 · \d+ ms · Switch user: on · <a href="\/v\/debug-switch-user\/vulnerable\/_debug\/">Profiler<\/a><\/aside>/;
const SECURITY = "Switch user: on, for any signed-in user. Add ?_switch_user=&lt;customer name&gt; to any address.";

test("the mode policies are the brief's", () => {
  assert.equal(vulnerablePolicy.toolbar, true);
  assert.equal(naivePolicy.toolbar, false);
  assert.equal(fixedPolicy.toolbar, false);
  const anna = { username: "anna.berg", role: "customer" };
  const admin = { username: "admin", role: "admin" };
  assert.ok(vulnerablePolicy.canSwitch !== false && vulnerablePolicy.canSwitch(anna) && vulnerablePolicy.canSwitch(admin));
  assert.ok(naivePolicy.canSwitch !== false && naivePolicy.canSwitch(anna));
  assert.equal(fixedPolicy.canSwitch, false, "no switching at all in production");
  assert.deepEqual(Object.keys(VARIANTS[ID]!).sort(), ["fixed", "naive", "vulnerable"]);
});

test("vulnerable: every page has the strip; the profiler has the four panels; Anna switches to admin", async () => {
  const s = await serve("vulnerable");
  try {
    for (const path of ["/", "/login"]) assert.match((await get(`${s.base}${path}`)).text, STRIP, path);
    const profiler = await get(`${s.base}/_debug/`);
    assert.equal(profiler.status, 200);
    for (const h of ["Request", "Database", "Security", "Users"]) assert.match(profiler.text, new RegExp(`<h2>${h}</h2>`), h);
    assert.ok(profiler.text.includes(SECURITY), "the Security panel");
    assert.ok(profiler.text.includes("SELECT username, role FROM users ORDER BY id LIMIT 8"), "the request's queries");
    assert.ok(profiler.text.includes("MySQL 8.4.3"), "the server");
    for (const u of USERS) assert.ok(profiler.text.includes(`<li>${u.username} <span class="role">${u.role}</span></li>`), u.username);
    assert.match(profiler.text, /<script src="\/static\/frame\.js" defer><\/script>/);

    const anna = await signIn(s.base, "anna.berg");
    const account = await get(`${s.base}/account`, anna);
    assert.match(account.text, /Welcome back, anna\.berg/);
    assert.match(account.text, STRIP);
    const sw = await get(`${s.base}/account?_switch_user=admin`, anna);
    assert.equal(sw.status, 303);
    assert.equal(sw.location, `/v/${ID}/vulnerable/admin`);
    assert.match(sw.setCookie, /^nordvik_session=[0-9a-f]{64}; Path=\/v\/debug-switch-user\/vulnerable\/; HttpOnly; SameSite=Lax$/);
    const admin = await get(`${s.base}/admin`, sw.cookie);
    assert.equal(admin.status, 200);
    assert.match(admin.text, /<span class="greeting">Welcome back, admin<\/span>/);
    assert.match(admin.text, STRIP);
    // The old session is gone: the switch replaced it.
    assert.equal((await get(`${s.base}/account`, anna)).status, 303);
    assert.deepEqual(s.events.map((e) => [e.kind, e.detail]), [["session", "switch user: anna.berg → admin (allowed: any signed-in user)"]]);
    // _exit goes back to Anna.
    const exit = await get(`${s.base}/admin?_switch_user=_exit`, sw.cookie);
    assert.equal(exit.status, 303);
    assert.equal(exit.location, `/v/${ID}/vulnerable/account`);
    assert.match((await get(`${s.base}/account`, exit.cookie)).text, /Welcome back, anna\.berg/);
  } finally {
    s.close();
  }
});

test("vulnerable and naive: without a session, ?_switch_user redirects to login; an unknown user is 404 No such user.", async () => {
  for (const mode of ["vulnerable", "naive"] as const) {
    const s = await serve(mode);
    try {
      const r = await get(`${s.base}/account?_switch_user=admin`);
      assert.equal(r.status, 303, mode);
      assert.equal(r.location, `/v/${ID}/${mode}/login`, mode);
      const who = await signIn(s.base, "anna.berg");
      for (const bad of ["nobody", "<b>x</b>", "x".repeat(200)]) {
        const nf = await get(`${s.base}/account?_switch_user=${encodeURIComponent(bad)}`, who);
        assert.equal(nf.status, 404, `${mode} ${bad}`);
        assert.match(nf.text, /No such user\./);
        assert.ok(!nf.text.includes("<b>x</b>"));
      }
      const twice = await get(`${s.base}/account?_switch_user=admin&_switch_user=erik.lund`, who);
      assert.equal(twice.status, 404, `${mode}: a repeated parameter`);
    } finally {
      s.close();
    }
  }
});

test("naive: no strip, _debug/ is 404, the switch still lands on admin", async () => {
  const s = await serve("naive");
  try {
    const anna = await signIn(s.base, "anna.berg");
    const account = await get(`${s.base}/account`, anna);
    assert.doesNotMatch(account.text, /dev-toolbar|Dev toolbar/);
    const debug = await get(`${s.base}/_debug/`, anna);
    assert.deepEqual([debug.status, debug.text], [404, "Not found"], "the shop's 404, as for any address it does not have");
    const sw = await get(`${s.base}/account?_switch_user=admin`, anna);
    assert.equal(sw.status, 303);
    assert.equal(sw.location, `/v/${ID}/naive/admin`);
    assert.match((await get(`${s.base}/admin`, sw.cookie)).text, /Welcome back, admin/);
  } finally {
    s.close();
  }
});

test("fixed: switching is off; every _switch_user, _exit included, means nothing: the page as without it, for anyone, the session unchanged; _debug/ is the shop's 404", async () => {
  const s = await serve("fixed");
  try {
    const anna = await signIn(s.base, "anna.berg");
    const admin = await signIn(s.base, "admin");
    /** The same answer as the address without the parameter: status, location and body, and no new session. */
    const same = async (path: string, cookie: string, what: string) => {
      const r = await get(`${s.base}${path}`, cookie);
      const plain = await get(`${s.base}${path.slice(0, path.indexOf("?"))}`, cookie);
      assert.deepEqual([r.status, r.location], [plain.status, plain.location], what);
      assert.equal(r.text.replace(/\d+ ms/g, ""), plain.text.replace(/\d+ ms/g, ""), what);
      assert.equal(r.setCookie, "", `${what}: no new session`);
      return r;
    };
    assert.match((await same("/account?_switch_user=admin", anna, "Anna to admin")).text, /Welcome back, anna\.berg/);
    assert.equal((await same("/account?_switch_user=admin", "", "no session")).location, `/v/${ID}/fixed/login`);
    assert.match((await same("/admin?_switch_user=erik.lund", admin, "admin to erik.lund")).text, /<span class="greeting">Welcome back, admin<\/span>/);
    await same("/admin?_switch_user=_exit", admin, "admin _exit");
    await same("/account?_switch_user=_exit", anna, "Anna _exit");
    // The profiler's address is the shop's 404, the same answer as any address it does not have.
    const debug = await get(`${s.base}/_debug/`, anna);
    const nowhere = await get(`${s.base}/nowhere/`, anna);
    assert.deepEqual([debug.status, debug.text], [404, "Not found"], "the profiler");
    assert.deepEqual([debug.status, debug.text], [nowhere.status, nowhere.text], "the same as any unknown address");
    assert.match((await get(`${s.base}/account`, anna)).text, /Welcome back, anna\.berg/, "Anna stays herself");
    assert.match((await get(`${s.base}/admin`, admin)).text, /<span class="greeting">Welcome back, admin<\/span>/, "admin stays admin");
    assert.deepEqual(
      s.events.map((e) => e.detail),
      [
        "switch user: anna.berg → admin refused (switching is off)",
        "switch user: anonymous → admin refused (switching is off)",
        "switch user: admin → erik.lund refused (switching is off)",
        "switch user: admin → _exit refused (switching is off)",
        "switch user: anna.berg → _exit refused (switching is off)",
      ],
    );
    assert.ok(s.events.every((e) => e.kind === "session" && e.variant === ID && e.mode === "fixed"));
  } finally {
    s.close();
  }
});

test("only GET switches: a POST with ?_switch_user is the page's own answer", async () => {
  const s = await serve("vulnerable");
  try {
    const anna = await signIn(s.base, "anna.berg");
    const r = await fetch(`${s.base}/logout?_switch_user=admin`, { method: "POST", redirect: "manual", headers: { cookie: anna } });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "login");
    assert.equal(s.events.length, 0);
  } finally {
    s.close();
  }
});

// ---- A05 public-bucket: the CDN in front of the assets bucket ------------------------------------
// The shop's `assets/` against a stand-in bucket on loopback that records what reaches it, as server.ts mounts a mode.

const BUCKET_ID = "public-bucket";
const CDN_PRODUCTS = [
  { id: 1, name: "Birch wood cutting board", price_sek: 349, description: "Birch" },
  { id: 2, name: "Wool blanket, fjord blue", price_sek: 1290, description: "Wool" },
  { id: 3, name: "Dala horse, red", price_sek: 199, description: "Horse" },
  { id: 5, name: "Lingonberry jam", price_sek: 69, description: "Jam" },
];
const cdnDb = {
  async query(sql: string) {
    if (sql === "SELECT id, name FROM categories ORDER BY id") return [[{ id: 1, name: "Kitchen" }, { id: 2, name: "Textiles" }]];
    if (sql.startsWith("SELECT id, name, price_sek, description FROM products")) return [CDN_PRODUCTS];
    throw new Error(`unexpected query: ${sql}`);
  },
  async execute(sql: string, params: unknown[]) {
    if (sql.startsWith("SELECT id, name, price_sek, description FROM products WHERE category_id = ?")) return [CDN_PRODUCTS.filter((p) => p.id === params[0])];
    throw new Error(`unexpected execute: ${sql}`);
  },
} as unknown as Pool;

interface Seen {
  url: string;
  headers: Record<string, string | string[] | undefined>;
}
type Upstream = (url: string, res: import("node:http").ServerResponse) => void;

/** A stand-in bucket: lists as S3 does for the listing, an SVG for a key; `answer` overrides it. */
async function cdnServe(mode: Mode, answer?: Upstream) {
  const { createServer } = await import("node:http");
  const factory = VARIANTS[BUCKET_ID]?.[mode];
  if (!factory) throw new Error(`${BUCKET_ID} has no ${mode} mode`);
  const seen: Seen[] = [];
  const storage = createServer((req, res) => {
    seen.push({ url: req.url ?? "", headers: req.headers });
    if (answer) return answer(req.url ?? "", res);
    if (req.url === `/nordvik-shop-assets-${mode}/`) {
      res.writeHead(200, { "content-type": "application/xml" });
      res.end('<?xml version="1.0" encoding="UTF-8"?>\n<ListBucketResult><Name>b</Name><Contents><Key>products/a.svg</Key></Contents><Contents><Key>labels/b.svg</Key></Contents></ListBucketResult>');
      return;
    }
    res.writeHead(200, { "content-type": "image/svg+xml", etag: '"0123456789abcdef0123456789abcdef"', "last-modified": "Tue, 30 Nov 2021 07:12:00 GMT", "x-amz-request-id": "ABC", server: "stand-in" });
    res.end('<svg xmlns="http://www.w3.org/2000/svg"><text>Erik Lund</text></svg>');
  });
  storage.listen(0, "127.0.0.1");
  await new Promise((r) => storage.once("listening", r));
  const previous = process.env["STORAGE_URL"];
  process.env["STORAGE_URL"] = `http://127.0.0.1:${(storage.address() as AddressInfo).port}`;
  const events: Ev[] = [];
  const deps: ShopDeps = { db: cdnDb, club: {} as Collection<Member>, trace: (e) => void events.push(e), variant: BUCKET_ID, mode };
  const app = express();
  app.use(`/v/${BUCKET_ID}/${mode}`, factory(deps));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    path: `/v/${BUCKET_ID}/${mode}`,
    seen,
    events,
    close: () => {
      server.close();
      storage.close();
      if (previous === undefined) delete process.env["STORAGE_URL"];
      else process.env["STORAGE_URL"] = previous;
    },
  };
}

/** A GET with the path exactly as written (fetch would fold `..` and `//`). */
async function rawGet(port: number, path: string, headers: Record<string, string> = {}) {
  const { request } = await import("node:http");
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("public-bucket is registered in all three modes, and the CDN is the same code in each", () => {
  const modes = VARIANTS[BUCKET_ID]!;
  assert.ok(modes.vulnerable && modes.naive && modes.fixed);
  assert.equal(modes.vulnerable, modes.naive);
  assert.equal(modes.naive, modes.fixed);
});

test("cdn: assets/ is the bucket's listing, unsigned, with no query and no cookie forwarded; the answer is marked as the CDN's", async () => {
  const s = await cdnServe("vulnerable");
  try {
    const r = await rawGet(s.port, `${s.path}/assets/?prefix=labels/&list-type=2`, { cookie: "nordvik_session=abc", authorization: "AWS4-HMAC-SHA256 x", "x-amz-date": "20211130T000000Z" });
    assert.equal(r.status, 200);
    assert.match(String(r.headers["content-type"]), /^application\/xml/);
    assert.match(r.text, /<ListBucketResult>/);
    assert.equal(r.headers["x-cache"], "Miss from cdn");
    assert.equal(r.headers["via"], "1.1 cdn.nordvik-cloud.example");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    // Every answer of the CDN, an XML listing included, is sandboxed and runs nothing.
    assert.match(String(r.headers["content-security-policy"]), /^default-src 'none'; sandbox; frame-ancestors http:\/\/127\.0\.0\.1:8080$/);
    assert.equal(s.seen.length, 1);
    assert.equal(s.seen[0]!.url, "/nordvik-shop-assets-vulnerable/");
    for (const h of ["cookie", "authorization", "x-amz-date"]) assert.equal(s.seen[0]!.headers[h], undefined, h);
    assert.deepEqual(s.events.map((e) => [e.kind, e.detail]), [["fetch", "cdn: GET /nordvik-shop-assets-vulnerable/ → 200 ListBucketResult (2 keys)"]]);
  } finally {
    s.close();
  }
});

test("cdn: a key passes Content-Type, ETag, Last-Modified and the status, and nothing else of the bucket's headers", async () => {
  const s = await cdnServe("naive");
  try {
    const r = await rawGet(s.port, `${s.path}/assets/labels/2021-11-30/order-1042.svg?x=1`);
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-type"], "image/svg+xml");
    assert.equal(r.headers["etag"], '"0123456789abcdef0123456789abcdef"');
    assert.equal(r.headers["last-modified"], "Tue, 30 Nov 2021 07:12:00 GMT");
    assert.match(String(r.headers["content-security-policy"]), /^default-src 'none'; sandbox; frame-ancestors http:\/\/127\.0\.0\.1:8080$/, "an object is sandboxed");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["x-amz-request-id"], undefined);
    assert.equal(r.headers["server"], undefined);
    assert.match(r.text, /Erik Lund/);
    assert.equal(s.seen[0]!.url, "/nordvik-shop-assets-naive/labels/2021-11-30/order-1042.svg");
    assert.deepEqual(s.events.map((e) => e.detail), ["cdn: GET /nordvik-shop-assets-naive/labels/2021-11-30/order-1042.svg → 200 image/svg+xml"]);
  } finally {
    s.close();
  }
});

test("cdn: a key that is not plain is the CDN's own 400 InvalidRequest, and never reaches the bucket", async () => {
  const s = await cdnServe("fixed");
  try {
    const bad = ["../", "%2e%2e/", "/labels/x.svg", "labels//x.svg", "labels/../x.svg", ".hidden", "-x", "a%00", "a b", "a%3F", "a".repeat(201), "labels/x.svg\\", "ä.svg"];
    for (const key of bad) {
      const r = await rawGet(s.port, `${s.path}/assets/${encodeURI(key).replace(/%25/g, "%")}`);
      assert.equal(r.status, 400, key);
      assert.match(String(r.headers["content-type"]), /^application\/xml/, key);
      assert.match(r.text, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<Error><Code>InvalidRequest<\/Code><Message>[^<]+<\/Message><RequestId>[0-9A-F]{16}<\/RequestId><\/Error>$/, key);
      assert.equal(r.headers["x-cache"], "Miss from cdn", key);
    }
    assert.equal(s.seen.length, 0, "nothing reached the bucket");
    const ok = await rawGet(s.port, `${s.path}/assets/${"a".repeat(200)}`);
    assert.equal(ok.status, 200);
    assert.equal(s.seen.length, 1);
  } finally {
    s.close();
  }
});

test("cdn: a slow bucket is a 504 after 3 s, a body over 1 MiB a 502, both the CDN's XML", async () => {
  const slow = await cdnServe("vulnerable", (_url, res) => void setTimeout(() => res.end("late"), 4000).unref());
  try {
    const t = Date.now();
    const r = await rawGet(slow.port, `${slow.path}/assets/`);
    assert.equal(r.status, 504);
    assert.match(r.text, /<Code>GatewayTimeout<\/Code>/);
    assert.ok(Date.now() - t < 3800, `${Date.now() - t} ms`);
  } finally {
    slow.close();
  }
  const big = await cdnServe("vulnerable", (_url, res) => {
    res.writeHead(200, { "content-type": "image/svg+xml" });
    res.end(Buffer.alloc(1024 * 1024 + 1, 0x61));
  });
  try {
    const r = await rawGet(big.port, `${big.path}/assets/products/a.svg`);
    assert.equal(r.status, 502);
    assert.match(r.text, /<Code>BadGateway<\/Code>/);
  } finally {
    big.close();
  }
});

test("cdn: the products page shows an image for the products the map names, and none for the others", async () => {
  const s = await cdnServe("fixed");
  try {
    const r = await rawGet(s.port, `${s.path}/products`);
    assert.equal(r.status, 200);
    // Loading the pictures puts nothing in the trace: a product's 200 is not traced.
    for (const src of [...r.text.matchAll(/<img class="card-img" src="([^"]+)"/g)].map((m) => m[1]!)) assert.equal((await rawGet(s.port, src)).status, 200);
    assert.deepEqual(s.events, []);
    const imgs = [...r.text.matchAll(/<img class="card-img" src="([^"]+)" alt="" width="\d+" height="\d+">/g)].map((m) => m[1]);
    assert.deepEqual(imgs, [`${s.path}/assets/products/birch-cutting-board.svg`, `${s.path}/assets/products/wool-blanket.svg`, `${s.path}/assets/products/lingonberry-jam.svg`]);
    assert.match(r.text, /<article class="card"><h2 title="Dala horse, red">/, "no image for the horse");
    assert.match(r.text, /<a href="\/v\/public-bucket\/fixed\/products">Products<\/a>/, "the header links the page");
    const cat = await rawGet(s.port, `${s.path}/products?category=2`);
    assert.equal([...cat.text.matchAll(/<img class="card-img"/g)].length, 1);
    assert.match(cat.text, /<a href="products\?category=2" aria-current="page">Textiles<\/a>/);
  } finally {
    s.close();
  }
});
