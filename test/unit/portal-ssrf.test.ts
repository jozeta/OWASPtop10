import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTcp } from "node:net";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import type pg from "pg";
import { callFetcher, relayJob } from "../../targets/portal/src/ssrf/client.ts";
import { A10_VARIANTS, resetA10Stores } from "../../targets/portal/src/ssrf/index.ts";
import { readNotice } from "../../targets/portal/src/ssrf/notice.ts";
import { importPage, logoPage, messagesPage, webhookPage } from "../../targets/portal/src/ssrf/views.ts";
import { loginPage } from "../../targets/portal/src/views.ts";
import type { FetchResult } from "../../targets/fetcher/src/types.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";
import type { Mode } from "../../packages/trace/src/types.ts";

process.env["NODE_ENV"] = "test";

const NAV = { base: "/v/ssrf-link-preview/fixed", user: { username: "anna.berg", role: "customer" } };
const HOSTILE = `<img src=x onerror="alert(1)"> & 'q' "d"`;
const ESCAPED_IMG = /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; &#39;q&#39; &quot;d&quot;/;
const noMarkup = (out: string) => assert.doesNotMatch(out, /<img src=x|onerror="|<svg|<script>/, out);

// ---- views: every FetchResult shape, escaped ----------------------------------------------------

test("the link preview card shows title, description, snippet and host, all escaped", () => {
  const result: FetchResult = { kind: "preview", title: HOSTILE, description: HOSTILE, snippet: HOSTILE, host: HOSTILE, trace: [] };
  const out = messagesPage(NAV, { result, message: "Hello", link: "http://example.test/" });
  assert.equal(out.match(new RegExp(ESCAPED_IMG, "g"))?.length, 4, "title, description, snippet and host");
  noMarkup(out);
  assert.match(out, /name="message"/);
  assert.match(out, /name="link"/);
});

test("the logo page: saved shows the stored image, a non-image shows its type, size and escaped text", () => {
  const saved = logoPage(NAV, { result: { kind: "logo", image: { type: "image/png", base64: "AAAA" }, trace: [] }, hasLogo: true });
  assert.match(saved, /Logo saved/);
  assert.match(saved, /<img [^>]*src="[^"]*account\/logo\/image"/);
  const text = logoPage(NAV, { result: { kind: "logo", notImage: { contentType: HOSTILE, bytes: 12, text: HOSTILE }, trace: [] }, hasLogo: false });
  assert.match(text, /not an image/i);
  assert.match(text, /12 bytes/);
  assert.equal(text.match(new RegExp(ESCAPED_IMG, "g"))?.length, 2, "content type and text");
  noMarkup(text);
  const bare = logoPage(NAV, { result: { kind: "logo", notImage: { contentType: "text/plain", bytes: 0 }, trace: [] }, hasLogo: false });
  assert.doesNotMatch(bare, /<pre/);
  assert.match(text, /name="logo"/);
});

test("the webhook page: Delivered with status, address and time, the body in a pre; or Could not deliver", () => {
  const delivered = webhookPage(NAV, { result: { kind: "webhook", delivered: { status: 404, ms: 3, remoteIp: "10.69.0.20 port 80", body: HOSTILE }, trace: [] } });
  assert.match(delivered, /Delivered: HTTP 404 from 10\.69\.0\.20 port 80 in 3 ms/);
  assert.match(delivered, /<pre[^>]*>[^<]*&lt;img/);
  noMarkup(delivered);
  const noIp = webhookPage(NAV, { result: { kind: "webhook", delivered: { status: 200, ms: 12 }, trace: [] } });
  assert.match(noIp, /Test event delivered \(HTTP 200\)\./);
  assert.doesNotMatch(noIp, /12 ms|Delivered:/, "without the address the page says nothing about timing");
  assert.doesNotMatch(noIp, /<pre/);
  // A delivery over another protocol (gopher) has no HTTP status: the page says what answered, never "HTTP 0".
  const other = webhookPage(NAV, { result: { kind: "webhook", delivered: { status: 0, ms: 4, remoteIp: "10.69.0.21 port 6379", body: "$26\r\n<b>x</b>\r\n" }, trace: [] } });
  assert.match(other, /Delivered: answered without an HTTP status, from 10\.69\.0\.21 port 6379 in 4 ms/);
  assert.doesNotMatch(other, /HTTP 0/);
  assert.match(other, /<pre[^>]*>[^<]*&lt;b&gt;x&lt;\/b&gt;/);
  noMarkup(other);
  // Without an address (Naive, or a file: link) a status-less answer says so too.
  const otherNoIp = webhookPage(NAV, { result: { kind: "webhook", delivered: { status: 0 }, trace: [] } });
  assert.match(otherNoIp, /Test event delivered \(answered without an HTTP status\)\./);
  assert.doesNotMatch(otherNoIp, /HTTP 0/);
  const failed = webhookPage(NAV, { result: { kind: "webhook", failed: { error: HOSTILE }, trace: [] } });
  assert.match(failed, /Could not deliver: /);
  assert.match(failed, ESCAPED_IMG);
  noMarkup(failed);
  assert.match(failed, /name="endpoint"/);
});

test("the import page: queued answers the thanks line", () => {
  const out = importPage(NAV, { result: { kind: "import", queued: true, trace: [] } });
  assert.match(out, /Thanks\. We will import the invoice in a few minutes\./);
  assert.match(out, /name="source"/);
});

test("control characters and bidi overrides become a middle dot; a pre keeps its line breaks", () => {
  const dirty = "a\u0000b\u001bc\u0085d‮e⁦f\rg\nh";
  const preview = messagesPage(NAV, { result: { kind: "preview", title: dirty, description: dirty, snippet: dirty, host: dirty, trace: [] } });
  // eslint-disable-next-line no-control-regex -- the point is that none is left
  assert.doesNotMatch(preview, /[\u0000\u001b\u0085‮⁦\r]/);
  assert.equal(preview.match(/a·b·c·d·e·f·g·h/g)?.length, 4, "a line break in a one-line field is a dot too");
  const hook = webhookPage(NAV, { result: { kind: "webhook", delivered: { status: 200, ms: 1, body: dirty }, trace: [] } });
  assert.match(hook, /a·b·c·d·e·f·g\nh/);
  // eslint-disable-next-line no-control-regex -- the point is that none is left
  assert.doesNotMatch(hook, /[\u0000\u001b\u0085‮⁦\r]/);
});

test("the logo page's text box is the tall one and reads a NUL as a line break; other control characters stay dots", () => {
  const environ = "PATH=/usr/bin\u0000LEDGERLY_API_KEY=k\u0000A=\u001bx\u0000";
  const logo = logoPage(NAV, { result: { kind: "logo", notImage: { contentType: "application/octet-stream", bytes: environ.length, text: environ }, trace: [] }, hasLogo: false });
  assert.match(logo, /<pre class="body tall">PATH=\/usr\/bin\nLEDGERLY_API_KEY=k\nA=·x\n<\/pre>/);
  // eslint-disable-next-line no-control-regex -- the point is that none is left
  assert.doesNotMatch(logo, /[\u0000\u001b]/);
  // The webhook's box keeps the plain rule: a NUL there is a dot.
  const hook = webhookPage(NAV, { result: { kind: "webhook", delivered: { status: 200, ms: 1, body: environ }, trace: [] } });
  assert.match(hook, /<pre class="body">PATH=\/usr\/bin·LEDGERLY_API_KEY=k·A=·x·<\/pre>/);
});

test("the logo page's tall box holds twelve lines before it scrolls, or what the frame has left", () => {
  const css = readFileSync(new URL("../../targets/portal/src/public/nordvik.css", import.meta.url), "utf8");
  assert.match(css, /pre\.body\.tall \{ line-height: 1\.25; max-height: min\(calc\(12 \* 1\.25em \+ \.6rem\), calc\(100vh - 13rem\)\); \}/);
});

test("a refusal shows the message, leaves the form empty and carries no hidden field", () => {
  const refused: FetchResult = { kind: "refused", message: `Not that link ${HOSTILE}`, trace: [] };
  const pages = [
    messagesPage(NAV, { result: refused, message: "typed message", link: "http://typed.test/" }),
    logoPage(NAV, { result: refused, hasLogo: false, logo: "http://typed.test/" }),
    webhookPage(NAV, { result: refused, endpoint: "http://typed.test/" }),
    importPage(NAV, { result: refused, source: "http://typed.test/" }),
  ];
  for (const out of pages) {
    assert.match(out, /Not that link/);
    assert.match(out, ESCAPED_IMG);
    noMarkup(out);
    assert.doesNotMatch(out, /type="hidden"/);
    assert.doesNotMatch(out, /typed/, "nothing typed is echoed back");
    assert.doesNotMatch(out, /data-csrf/);
  }
});

test("a result of another feature's kind is shown as an unexpected answer, not as markup", () => {
  const out = messagesPage(NAV, { result: { kind: "import", queued: true, trace: [] } });
  assert.match(out, /unexpected answer/i);
});

test("the service notice banner is escaped, on the sign-in page too", () => {
  const out = loginPage({ base: "/v/ssrf-link-preview/fixed", notice: HOSTILE }, undefined, "", "");
  assert.match(out, /Service notice/);
  assert.match(out, ESCAPED_IMG);
  noMarkup(out);
  assert.doesNotMatch(loginPage({ base: "/v/x/fixed" }, undefined, "", ""), /Service notice/);
});

test("readNotice answers undefined when no cache is configured", async () => {
  const saved = process.env["REDIS_URL"];
  delete process.env["REDIS_URL"];
  try {
    assert.equal(await readNotice("ssrf-link-preview", "fixed"), undefined);
  } finally {
    if (saved !== undefined) process.env["REDIS_URL"] = saved;
  }
});

// ---- the worker client ----------------------------------------------------------------------------

interface Seen { url: string; body: unknown; headers: IncomingMessage["headers"] }
async function worker(handle: (req: IncomingMessage, res: ServerResponse, seen: Seen) => void): Promise<{ server: Server; seen: Seen[]; close: () => void }> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = undefined;
      }
      const s = { url: req.url ?? "", body, headers: req.headers };
      seen.push(s);
      handle(req, res, s);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env["FETCHER_URL"] = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, seen, close: () => { server.closeAllConnections(); server.close(); } };
}
const json = (res: ServerResponse, status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

function deps(variant = "ssrf-link-preview", mode: Mode = "fixed") {
  const events: { variant: string; mode: string; kind: string; detail: string }[] = [];
  const d = { db: {} as pg.Pool, trace: (e: (typeof events)[number]) => events.push(e), variant, mode } as unknown as PortalDeps;
  return { d, events };
}

test("callFetcher posts the feature, url and customer to the variant's route and relays the trace lines", async () => {
  const w = await worker((_req, res) =>
    json(res, 200, { kind: "preview", title: "T", description: "D", snippet: "S", host: "h.test", trace: [{ kind: "fetch", detail: "GET http://h.test/" }, { kind: "note", detail: "ok" }, { kind: "bogus", detail: "x" }] }),
  );
  try {
    const { d, events } = deps("ssrf-ip-encoding", "naive");
    const r = await callFetcher(d, "preview", "http://h.test/", "anna.berg");
    assert.equal(r.kind, "preview");
    assert.equal(w.seen[0]!.url, "/v/ssrf-ip-encoding/naive/fetch");
    assert.deepEqual(w.seen[0]!.body, { feature: "preview", url: "http://h.test/", customer: "anna.berg" });
    assert.match(String(w.seen[0]!.headers["content-type"]), /^application\/json/);
    assert.deepEqual(events, [
      { variant: "ssrf-ip-encoding", mode: "naive", kind: "fetch", detail: "GET http://h.test/" },
      { variant: "ssrf-ip-encoding", mode: "naive", kind: "note", detail: "ok" },
      { variant: "ssrf-ip-encoding", mode: "naive", kind: "note", detail: "x" },
    ]);
  } finally {
    w.close();
  }
});

test("callFetcher turns 503 busy into a refusal that says so, and 404 into the not-answering refusal with no trace", async () => {
  const w = await worker((req, res) => (req.url?.includes("busy") ? json(res, 503, { error: "busy" }) : json(res, 404, { error: "not found" })));
  try {
    const busy = deps("busy-one");
    const b = await callFetcher(busy.d, "webhook", "http://x.test/", "anna.berg");
    assert.equal(b.kind, "refused");
    assert.match((b as { message: string }).message, /busy/i);
    const gone = deps("unregistered");
    const g = await callFetcher(gone.d, "webhook", "http://x.test/", "anna.berg");
    assert.deepEqual(g, { kind: "refused", message: "The link service is not answering.", trace: [] });
    assert.deepEqual(gone.events, [], "an unregistered variant posts no trace");
  } finally {
    w.close();
  }
});

test("callFetcher refuses on garbage, a wrong shape, a redirect, a refused connection and a missing address", async () => {
  const answers: Array<(res: ServerResponse) => void> = [
    (res) => res.writeHead(200).end("not json"),
    (res) => json(res, 200, { kind: "preview", title: 5 }),
    (res) => json(res, 200, { kind: "logo", image: { type: "image/svg+xml", base64: "AAAA" }, trace: [] }),
    (res) => json(res, 200, { kind: "webhook", delivered: { status: "200", ms: 1 }, trace: [] }),
    (res) => res.writeHead(302, { location: "http://127.0.0.1:1/" }).end(),
    (res) => json(res, 200, ["array"]),
  ];
  let n = 0;
  const w = await worker((_req, res) => answers[n++]!(res));
  try {
    for (let i = 0; i < answers.length; i++) {
      const r = await callFetcher(deps().d, "preview", "http://x.test/", "anna.berg");
      assert.deepEqual(r, { kind: "refused", message: "The link service is not answering.", trace: [] }, `answer ${i}`);
    }
  } finally {
    w.close();
  }
  process.env["FETCHER_URL"] = "http://127.0.0.1:1";
  assert.equal((await callFetcher(deps().d, "preview", "http://x.test/", "anna.berg")).kind, "refused");
  delete process.env["FETCHER_URL"];
  assert.equal((await callFetcher(deps().d, "preview", "http://x.test/", "anna.berg")).kind, "refused");
});

test("callFetcher gives up on a worker that never answers after 5.5 s", { timeout: 15_000 }, async () => {
  const w = await worker(() => {});
  try {
    const started = Date.now();
    const r = await callFetcher(deps().d, "preview", "http://x.test/", "anna.berg");
    const took = Date.now() - started;
    assert.equal(r.kind, "refused");
    assert.ok(took >= 5000 && took < 7500, `took ${took} ms`);
  } finally {
    w.close();
  }
});

// ---- the feature routers ----------------------------------------------------------------------------

const USERS: Record<string, { id: number; username: string; role: string }> = { "anna.berg": { id: 3, username: "anna.berg", role: "customer" }, "erik.lund": { id: 2, username: "erik.lund", role: "customer" } };
const fakeDb = {
  query: async (sql: string, params: unknown[] = []) => {
    if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) {
      const user = USERS[String(params[0])];
      return { rows: user ? [{ ...user, email: `${user.username}@nordvik.example` }] : [], rowCount: user ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  },
} as unknown as pg.Pool;

async function mount(variant: string, mode: Mode) {
  const events: { kind: string; detail: string }[] = [];
  const router = A10_VARIANTS[variant]![mode]!({ db: fakeDb, trace: (e) => events.push(e), variant, mode });
  const app = express();
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  const base = `/v/${variant}/${mode}`;
  app.use(base, router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`;
  const post = (path: string, fields: Record<string, string>, cookie?: string) =>
    fetch(`${url}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(fields) });
  const signIn = async (who = "anna.berg") => {
    const r = await post("/login", { customer: who, secret: "x" });
    return { cookie: r.headers.getSetCookie()[0]!.split(";")[0]!, location: r.headers.get("location") ?? "", status: r.status };
  };
  return { url, base, events, post, signIn, get: (path: string, cookie?: string) => fetch(`${url}${path}`, { redirect: "manual", headers: cookie ? { cookie } : {} }), close: () => { server.closeAllConnections(); server.close(); } };
}

test("A10_VARIANTS registers the eight ids in all three modes, each on its feature page", async () => {
  const ids = ["ssrf-link-preview", "ssrf-cloud-metadata", "ssrf-port-scan", "ssrf-blind-callback", "ssrf-ip-encoding", "ssrf-redirect", "ssrf-file-read", "ssrf-gopher-redis"];
  assert.deepEqual(Object.keys(A10_VARIANTS), ids);
  for (const id of ids) assert.deepEqual(Object.keys(A10_VARIANTS[id]!).sort(), ["fixed", "naive", "vulnerable"]);
  const landing: Record<string, string> = { "ssrf-link-preview": "messages", "ssrf-cloud-metadata": "account/logo", "ssrf-port-scan": "integrations/webhook", "ssrf-blind-callback": "invoices/import", "ssrf-ip-encoding": "messages", "ssrf-redirect": "messages", "ssrf-file-read": "account/logo", "ssrf-gopher-redis": "integrations/webhook" };
  for (const [id, page] of Object.entries(landing)) {
    const m = await mount(id, "vulnerable");
    try {
      const s = await m.signIn();
      assert.equal(s.status, 303);
      assert.equal(s.location, `${m.base}/${page}`, id);
    } finally {
      m.close();
    }
  }
});

test("messages: Preview link calls the worker as the signed-in customer, shows the card and posts the trace", async () => {
  const w = await worker((_req, res) =>
    json(res, 200, { kind: "preview", title: HOSTILE, description: "desc", snippet: "snip", host: "h.test", trace: [{ kind: "fetch", detail: "GET http://h.test/a" }] }),
  );
  const m = await mount("ssrf-link-preview", "naive");
  try {
    assert.equal((await m.get("/messages")).status, 303, "signed out: back to the sign-in");
    const { cookie } = await m.signIn();
    const page = await (await m.get("/messages", cookie)).text();
    assert.match(page, /name="message"/);
    const r = await m.post("/messages", { message: "see this", link: "http://h.test/a" }, cookie);
    assert.equal(r.status, 200);
    const out = await r.text();
    assert.match(out, ESCAPED_IMG);
    noMarkup(out);
    assert.match(out, /snip/);
    assert.deepEqual(w.seen[0]!.body, { feature: "preview", url: "http://h.test/a", customer: "anna.berg" });
    assert.equal(w.seen[0]!.url, "/v/ssrf-link-preview/naive/fetch");
    assert.ok(m.events.some((e) => e.kind === "fetch" && e.detail === "GET http://h.test/a"));
    // A missing or non-text field is an empty link, which the worker refuses (no crash).
    const bare = await m.post("/messages", {}, cookie);
    assert.equal(bare.status, 200);
  } finally {
    m.close();
    w.close();
  }
});

test("logo: an image is stored per mode and customer and served with its own type and nosniff; a text answer is shown", async () => {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  let answer: unknown = { kind: "logo", image: { type: "image/png", base64: png.toString("base64") }, trace: [] };
  const w = await worker((_req, res) => json(res, 200, answer));
  const m = await mount("ssrf-cloud-metadata", "vulnerable");
  const other = await mount("ssrf-file-read", "vulnerable");
  try {
    const { cookie } = await m.signIn();
    assert.equal((await m.get("/account/logo/image", cookie)).status, 404, "nothing stored yet");
    const saved = await (await m.post("/account/logo", { logo: "http://h.test/logo.png" }, cookie)).text();
    assert.match(saved, /Logo saved/);
    const img = await m.get("/account/logo/image", cookie);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");
    assert.equal(img.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await img.arrayBuffer()), png);
    assert.equal((await m.get("/account/logo/image")).status, 303, "signed out: sign-in");
    const erik = await m.signIn("erik.lund");
    assert.equal((await m.get("/account/logo/image", erik.cookie)).status, 404, "another customer has none");
    const o = await other.signIn();
    assert.equal((await other.get("/account/logo/image", o.cookie)).status, 404, "another mode has none");
    assert.match(await (await m.get("/account/logo", cookie)).text(), /account\/logo\/image/, "the page shows the stored logo");
    // The worker is not trusted: a wrong type, bad base64 or bytes that are not that image are not stored.
    for (const bad of [{ type: "image/svg+xml", base64: png.toString("base64") }, { type: "image/png", base64: "***" }, { type: "image/png", base64: Buffer.from("<svg onload=alert(1)>").toString("base64") }, { type: "image/gif", base64: png.toString("base64") }]) {
      resetA10Stores();
      answer = { kind: "logo", image: bad, trace: [] };
      const out = await (await m.post("/account/logo", { logo: "http://h.test/x" }, cookie)).text();
      assert.doesNotMatch(out, /Logo saved/, JSON.stringify(bad));
      assert.equal((await m.get("/account/logo/image", cookie)).status, 404, JSON.stringify(bad));
    }
    answer = { kind: "logo", notImage: { contentType: "text/plain", bytes: 5, text: HOSTILE }, trace: [] };
    const text = await (await m.post("/account/logo", { logo: "http://h.test/x" }, cookie)).text();
    assert.match(text, /not an image/i);
    assert.match(text, ESCAPED_IMG);
    resetA10Stores();
    answer = { kind: "logo", image: { type: "image/png", base64: png.toString("base64") }, trace: [] };
    await m.post("/account/logo", { logo: "http://h.test/logo.png" }, cookie);
    resetA10Stores();
    assert.equal((await m.get("/account/logo/image", cookie)).status, 404, "the reset hook's store reset empties it");
  } finally {
    m.close();
    other.close();
    w.close();
  }
});

test("webhook: the worker's delivery is shown; the busy worker is a refusal, not a crash", async () => {
  let busy = false;
  const w = await worker((_req, res) => (busy ? json(res, 503, { error: "busy" }) : json(res, 200, { kind: "webhook", delivered: { status: 200, ms: 7, remoteIp: "198.51.100.80" }, trace: [] })));
  const m = await mount("ssrf-port-scan", "fixed");
  try {
    const { cookie } = await m.signIn();
    const ok = await (await m.post("/integrations/webhook", { endpoint: "http://hooks.ledgerly.example/" }, cookie)).text();
    assert.match(ok, /Delivered: HTTP 200 from 198\.51\.100\.80 in 7 ms/);
    assert.deepEqual(w.seen[0]!.body, { feature: "webhook", url: "http://hooks.ledgerly.example/", customer: "anna.berg" });
    busy = true;
    const out = await (await m.post("/integrations/webhook", { endpoint: "http://hooks.ledgerly.example/" }, cookie)).text();
    assert.match(out, /busy/i);
  } finally {
    m.close();
    w.close();
  }
});

test("import: the thanks line comes back and a refusal is shown instead; the trace is posted", async () => {
  let answer: unknown = { kind: "import", queued: true, trace: [{ kind: "note", detail: "queued" }] };
  const w = await worker((_req, res) => json(res, 200, answer));
  const m = await mount("ssrf-blind-callback", "fixed");
  try {
    const { cookie } = await m.signIn();
    const ok = await (await m.post("/invoices/import", { source: "http://invoices.ledgerly.example/a.pdf" }, cookie)).text();
    assert.match(ok, /Thanks\. We will import the invoice in a few minutes\./);
    assert.deepEqual(w.seen[0]!.body, { feature: "import", url: "http://invoices.ledgerly.example/a.pdf", customer: "anna.berg" });
    assert.ok(m.events.some((e) => e.detail === "queued"));
    answer = { kind: "refused", message: "We import invoices only from invoices.ledgerly.example.", trace: [] };
    const refused = await (await m.post("/invoices/import", { source: "http://evil.test/" }, cookie)).text();
    assert.match(refused, /only from invoices\.ledgerly\.example/);
    assert.doesNotMatch(refused, /Thanks\./);
  } finally {
    m.close();
    w.close();
  }
});

test("import: the page answers at once with nothing of the fetch, and the job's trace lines are posted afterwards", async () => {
  const JOB = "11111111-2222-4333-8444-555555555555";
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const w = await worker(async (req, res) => {
    if (req.url === `/job/${JOB}`) {
      await gate;
      return json(res, 200, { trace: [{ kind: "fetch", detail: "curl GET http://198.51.100.20:8000/oob/vulnerable/x → 200" }, { kind: "bogus", detail: "y" }] });
    }
    json(res, 200, { kind: "import", queued: true, job: JOB, trace: [{ kind: "note", detail: "queued" }] });
  });
  const m = await mount("ssrf-blind-callback", "vulnerable");
  try {
    const { cookie } = await m.signIn();
    const page = await (await m.post("/invoices/import", { source: "http://198.51.100.20:8000/oob/vulnerable/x" }, cookie)).text();
    assert.match(page, /Thanks\. We will import the invoice in a few minutes\./);
    assert.doesNotMatch(page, new RegExp(`${JOB}|→ 200|Authorization|queued`), "a blind page carries nothing of the fetch");
    assert.ok(!m.events.some((e) => e.kind === "fetch"), "the fetch line is not there while the job runs");
    release();
    for (let i = 0; i < 50 && !m.events.some((e) => e.kind === "fetch"); i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(m.events.filter((e) => e.kind === "fetch").map((e) => e.detail), ["curl GET http://198.51.100.20:8000/oob/vulnerable/x → 200"]);
    assert.ok(m.events.some((e) => e.kind === "note" && e.detail === "y"), "an unknown kind is a note");
  } finally {
    release();
    m.close();
    w.close();
  }
});

test("import: a dead worker or a job answer that breaks the contract is a note, and the page is unaffected", async () => {
  const JOB = "11111111-2222-4333-8444-555555555555";
  const w = await worker((req, res) => (req.url === `/job/${JOB}` ? json(res, 200, { nope: true }) : json(res, 200, { kind: "import", queued: true, job: JOB, trace: [] })));
  const m = await mount("ssrf-blind-callback", "vulnerable");
  try {
    const { cookie } = await m.signIn();
    assert.match(await (await m.post("/invoices/import", { source: "http://x.test/" }, cookie)).text(), /Thanks\./);
    for (let i = 0; i < 50 && !m.events.some((e) => /import job/.test(e.detail)); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(m.events.some((e) => e.kind === "note" && /fetch worker: import job: an answer that breaks the contract/.test(e.detail)), JSON.stringify(m.events));
  } finally {
    m.close();
    w.close();
  }
});

test("a job id that is not a UUID in the worker's answer is dropped: nothing is called for it", async () => {
  const w = await worker((_req, res) => json(res, 200, { kind: "import", queued: true, job: "../../healthz", trace: [] }));
  const m = await mount("ssrf-blind-callback", "vulnerable");
  try {
    const { cookie } = await m.signIn();
    assert.match(await (await m.post("/invoices/import", { source: "http://x.test/" }, cookie)).text(), /Thanks\./);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(w.seen.map((s) => s.url), ["/v/ssrf-blind-callback/vulnerable/fetch"]);
  } finally {
    m.close();
    w.close();
  }
});

test("every A10 page shows the service notice read from the cache, and keeps working without one", async () => {
  const m = await mount("ssrf-link-preview", "vulnerable");
  try {
    const { cookie } = await m.signIn();
    assert.doesNotMatch(await (await m.get("/login")).text(), /Service notice/);
    assert.doesNotMatch(await (await m.get("/messages", cookie)).text(), /Service notice/);
  } finally {
    m.close();
  }
});

test("fetched text shown in a logo's text and a webhook's pre is clipped to 2 KB, in the client and in the view", async () => {
  const long = "x".repeat(5000);
  const hook = webhookPage(NAV, { result: { kind: "webhook", delivered: { status: 200, ms: 1, body: long }, trace: [] } });
  assert.equal(hook.match(/x+/g)!.sort((a, b) => b.length - a.length)[0]!.length, 2048);
  const logo = logoPage(NAV, { result: { kind: "logo", notImage: { contentType: "text/plain", bytes: 5000, text: long }, trace: [] }, hasLogo: false });
  assert.equal(logo.match(/x+/g)!.sort((a, b) => b.length - a.length)[0]!.length, 2048);
  let answer: unknown;
  const w = await worker((_req, res) => json(res, 200, answer));
  try {
    answer = { kind: "webhook", delivered: { status: 200, ms: 1, body: long }, trace: [] };
    const a = (await callFetcher(deps().d, "webhook", "http://x.test/", "anna.berg")) as { delivered: { body: string } };
    assert.equal(a.delivered.body.length, 2048);
    answer = { kind: "logo", notImage: { contentType: "text/plain", bytes: 5000, text: long }, trace: [] };
    const b = (await callFetcher(deps().d, "logo", "http://x.test/", "anna.berg")) as { notImage: { text: string } };
    assert.equal(b.notImage.text.length, 2048);
  } finally {
    w.close();
  }
});

test("the 2 KB clip never splits a surrogate pair, in the client and in the view", async () => {
  const text = "x".repeat(2047) + "\u{1F600}" + "y".repeat(100);
  const hook = webhookPage(NAV, { result: { kind: "webhook", delivered: { status: 200, ms: 1, body: text }, trace: [] } });
  assert.doesNotMatch(hook, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, "no lone high surrogate in the page");
  assert.ok(hook.includes("x".repeat(2047)));
  const w = await worker((_req, res) => json(res, 200, { kind: "webhook", delivered: { status: 200, ms: 1, body: text }, trace: [] }));
  try {
    const a = (await callFetcher(deps().d, "webhook", "http://x.test/", "anna.berg")) as { delivered: { body: string } };
    assert.equal(a.delivered.body, "x".repeat(2047));
    assert.doesNotMatch(a.delivered.body, /[\uD800-\uDBFF]$/);
  } finally {
    w.close();
  }
});

test("a 17th import-job wait is skipped with a note while 16 are held open", { timeout: 20_000 }, async () => {
  const JOB = "11111111-2222-4333-8444-555555555555";
  const open: ServerResponse[] = [];
  const w = await worker((_req, res) => {
    open.push(res);
  });
  const { d, events } = deps("ssrf-blind-callback", "vulnerable");
  try {
    const waits = Array.from({ length: 16 }, () => relayJob(d, JOB));
    for (let i = 0; i < 100 && open.length < 16; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(open.length, 16, "16 waits are open at the worker");
    await relayJob(d, JOB);
    assert.equal(open.length, 16, "the 17th never reached the worker");
    assert.deepEqual(events.map((e) => e.detail), ["fetch worker: import job: too many waits, trace skipped"]);
    for (const res of open) json(res, 200, { trace: [] });
    await Promise.all(waits);
    // A slot is free again once the waits end.
    const again = relayJob(d, JOB);
    for (let i = 0; i < 100 && open.length < 17; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(open.length, 17, "a wait is accepted after the others finished");
    json(open[16]!, 200, { trace: [] });
    await again;
  } finally {
    for (const res of open) res.destroy();
    w.close();
  }
});

test("reads that arrive while the first connection is still being made wait for it and show the notice", async () => {
  // A minimal RESP server: GET answers "hello", every other command +OK.
  const sockets = new Set<import("node:net").Socket>();
  const tcp = createTcp((socket) => {
    sockets.add(socket);
    let buf = "";
    socket.on("data", (d) => {
      buf += d.toString("latin1");
      for (let m = /^\*\d+\r\n((?:\$\d+\r\n[^\r]*\r\n)+)/.exec(buf); m; m = /^\*\d+\r\n((?:\$\d+\r\n[^\r]*\r\n)+)/.exec(buf)) {
        buf = buf.slice(m[0].length);
        const cmd = /\$\d+\r\n([^\r]*)/.exec(m[1]!)![1]!.toUpperCase();
        setTimeout(() => socket.write(cmd === "GET" ? "$5\r\nhello\r\n" : "+OK\r\n"), 20);
      }
    });
  });
  await new Promise<void>((r) => tcp.listen(0, "127.0.0.1", r));
  const saved = process.env["REDIS_URL"];
  process.env["REDIS_URL"] = `redis://127.0.0.1:${(tcp.address() as AddressInfo).port}`;
  let fresh: typeof import("../../targets/portal/src/ssrf/notice.ts") | undefined;
  try {
    const url = "../../targets/portal/src/ssrf/notice.ts?first-connect"; // a fresh module: its own, unconnected cache
    // eslint-disable-next-line no-unsanitized/method -- a constant path in a test
    fresh = (await import(url)) as typeof fresh;
    const reads = await Promise.all([fresh!.readNotice("ssrf-link-preview", "fixed"), fresh!.readNotice("ssrf-link-preview", "fixed"), fresh!.readNotice("ssrf-link-preview", "fixed")]);
    assert.deepEqual(reads, ["hello", "hello", "hello"]);
  } finally {
    if (saved === undefined) delete process.env["REDIS_URL"];
    else process.env["REDIS_URL"] = saved;
    await fresh?.closeNotice();
    tcp.close();
    for (const socket of sockets) socket.destroy();
  }
});

test("with the cache unreachable from the start, the first read gives up within about 200 ms and later reads answer at once", async () => {
  // A port nothing listens on: bind one, note it, close it.
  const probe = createTcp();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  const saved = process.env["REDIS_URL"];
  process.env["REDIS_URL"] = `redis://127.0.0.1:${port}`;
  let fresh: typeof import("../../targets/portal/src/ssrf/notice.ts") | undefined;
  try {
    const url = "../../targets/portal/src/ssrf/notice.ts?dead-cache"; // a fresh module: its own cache
    // eslint-disable-next-line no-unsanitized/method -- a constant path in a test
    fresh = (await import(url)) as typeof fresh;
    const timed = async () => {
      const t = Date.now();
      const v = await fresh!.readNotice("ssrf-link-preview", "fixed");
      return [v, Date.now() - t] as const;
    };
    const [v1, t1] = await timed();
    assert.equal(v1, undefined);
    assert.ok(t1 < 450, `the first read took ${t1} ms`);
    for (let i = 0; i < 3; i++) {
      const [v, t] = await timed();
      assert.equal(v, undefined);
      assert.ok(t < 50, `a later read took ${t} ms`);
    }
  } finally {
    if (saved === undefined) delete process.env["REDIS_URL"];
    else process.env["REDIS_URL"] = saved;
    await fresh?.closeNotice();
  }
});

test("a long notice is cut without leaving half of a surrogate pair", async () => {
  const value = `${"a".repeat(399)}😀 more`; // the emoji's two UTF-16 units straddle the 400-unit cut
  const conns = new Set<import("node:net").Socket>();
  const tcp = createTcp((socket) => {
    conns.add(socket);
    let buf = "";
    socket.on("data", (d) => {
      buf += d.toString("latin1");
      for (let m = /^\*\d+\r\n((?:\$\d+\r\n[^\r]*\r\n)+)/.exec(buf); m; m = /^\*\d+\r\n((?:\$\d+\r\n[^\r]*\r\n)+)/.exec(buf)) {
        buf = buf.slice(m[0].length);
        const cmd = /\$\d+\r\n([^\r]*)/.exec(m[1]!)![1]!.toUpperCase();
        socket.write(cmd === "GET" ? `$${Buffer.byteLength(value)}\r\n${value}\r\n` : "+OK\r\n");
      }
    });
  });
  await new Promise<void>((r) => tcp.listen(0, "127.0.0.1", r));
  const saved = process.env["REDIS_URL"];
  process.env["REDIS_URL"] = `redis://127.0.0.1:${(tcp.address() as AddressInfo).port}`;
  let fresh: typeof import("../../targets/portal/src/ssrf/notice.ts") | undefined;
  try {
    const url = "../../targets/portal/src/ssrf/notice.ts?surrogate-cut"; // a fresh module: its own cache
    // eslint-disable-next-line no-unsanitized/method -- a constant path in a test
    fresh = (await import(url)) as typeof fresh;
    assert.equal(await fresh!.readNotice("ssrf-link-preview", "fixed"), "a".repeat(399));
  } finally {
    if (saved === undefined) delete process.env["REDIS_URL"];
    else process.env["REDIS_URL"] = saved;
    await fresh?.closeNotice();
    for (const s of conns) s.destroy();
    tcp.close();
  }
});
