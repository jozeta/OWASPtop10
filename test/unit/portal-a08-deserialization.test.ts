// The insecure-deserialization lesson's portal pages (A08, R5) against a stand-in preferences service: every page of
// the variant reads `nordvik_prefs` (base64 of the JSON, F7), posts its text to the service's `/read/<mode>`, and shows
// the theme it answers; a refused value resets the cookie; no service is a 503 with the portal's words.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import type pg from "pg";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";
import type { ModeFactory, PortalDeps } from "../../targets/portal/src/variants/index.ts";
import { DEFAULT_COOKIE, MESSAGES, PREFS_COOKIE, READ_TIMEOUT_MS } from "../../targets/portal/src/variants/insecure-deserialization/index.ts";
import { READ_BOUNDS } from "../../targets/prefs/src/read.ts";

process.env["NODE_ENV"] = "test";
const ID = "insecure-deserialization";
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

const db = {
  query: async (sql: string) => {
    if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) return { rows: [{ id: 3, username: "anna.berg", role: "customer", email: "anna.berg@nordvik.example" }], rowCount: 1 };
    if (sql.includes("full_name")) return { rows: [{ full_name: "Anna Berg", email: "anna.berg@nordvik.example" }], rowCount: 1 };
    return { rows: [{ n: "4" }], rowCount: 1 };
  },
} as unknown as pg.Pool;

/** A stand-in preferences service: records each read and answers with `reply`. */
async function fakePrefs(reply: (mode: string, text: string) => { status: number; body: string }) {
  const reads: { mode: string; text: string; type: string }[] = [];
  const server = http.createServer((req, res) => {
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => (text += c));
    req.on("end", () => {
      const mode = (req.url ?? "").replace(/^\/read\//, "");
      reads.push({ mode, text, type: req.headers["content-type"] ?? "" });
      const r = reply(mode, text);
      res.writeHead(r.status, { "content-type": "application/json" }).end(r.body);
    });
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    reads,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

async function servePortal(prefsUrl: string | undefined, mode: "vulnerable" | "naive" | "fixed" = "fixed") {
  if (prefsUrl === undefined) delete process.env["PREFS_URL"];
  else process.env["PREFS_URL"] = prefsUrl;
  const traced: string[] = [];
  const deps: PortalDeps = { db, trace: (e) => traced.push(e.detail ?? ""), variant: ID, mode };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(`/v/${ID}/${mode}`, (VARIANTS[ID]![mode] as ModeFactory)(deps));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/${ID}/${mode}`;
  const get = async (path: string, cookie?: string) => {
    const res = await fetch(`${base}/${path}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
    return { status: res.status, setCookies: res.headers.getSetCookie(), text: await res.text(), location: res.headers.get("location") ?? "" };
  };
  return { base, get, traced, close: () => server.close() };
}

const prefsCookie = (value: string) => `${PREFS_COOKIE}=${value}`;
const setCookie = (mode: string, value: string) => `${PREFS_COOKIE}=${value}; Path=/v/${ID}/${mode}/; HttpOnly; SameSite=Lax`;

test("the variant is mounted in every mode, and the default cookie is base64 of the lesson's JSON", () => {
  assert.deepEqual(Object.keys(VARIANTS[ID] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
  assert.equal(DEFAULT_COOKIE, "eyJ0aGVtZSI6ImxpZ2h0IiwibGFuZyI6InN2In0=");
  assert.equal(Buffer.from(DEFAULT_COOKIE, "base64").toString(), '{"theme":"light","lang":"sv"}');
});

test("without the cookie the sign-in page sets the default, unencoded, on the mode's path, and asks the service nothing", async () => {
  const prefs = await fakePrefs(() => ({ status: 200, body: '{"prefs":null}' }));
  const p = await servePortal(prefs.url, "vulnerable");
  try {
    const r = await p.get("login");
    assert.equal(r.status, 200);
    assert.deepEqual(r.setCookies, [setCookie("vulnerable", DEFAULT_COOKIE)]);
    assert.match(r.text, /<h1>Sign in to the customer portal<\/h1>/);
    assert.doesNotMatch(r.text, /theme-contrast|data-theme/);
    assert.equal(prefs.reads.length, 0);
  } finally {
    p.close();
    prefs.close();
  }
});

test("with the cookie, its decoded text goes to /read/<mode> as text/plain, and the answer's theme is the page's", async () => {
  const prefs = await fakePrefs(() => ({ status: 200, body: '{"prefs":{"theme":"contrast","lang":"en"}}' }));
  const p = await servePortal(prefs.url, "naive");
  try {
    const text = '{"theme":"contrast","lang":"en"}';
    const r = await p.get("login", prefsCookie(b64(text)));
    assert.equal(r.status, 200);
    assert.deepEqual(r.setCookies, [], "a cookie the service read is left as it is");
    assert.match(r.text, /<html lang="en" class="theme-contrast"/);
    assert.deepEqual(prefs.reads, [{ mode: "naive", text, type: "text/plain; charset=utf-8" }]);
  } finally {
    p.close();
    prefs.close();
  }
});

test("a refused value resets the cookie to the default, shows the light theme and says so in the trace", async () => {
  const prefs = await fakePrefs(() => ({ status: 200, body: '{"prefs":null}' }));
  const p = await servePortal(prefs.url, "fixed");
  try {
    const r = await p.get("login", prefsCookie(b64('{"theme":"blue"}')));
    assert.equal(r.status, 200);
    assert.deepEqual(r.setCookies, [setCookie("fixed", DEFAULT_COOKIE)]);
    assert.doesNotMatch(r.text, /theme-contrast|data-theme/);
    assert.ok(p.traced.some((t) => t.startsWith("prefs: refused the cookie")), p.traced.join("\n"));
  } finally {
    p.close();
    prefs.close();
  }
});

test("a cookie that is not base64 is refused without asking the service", async () => {
  const prefs = await fakePrefs(() => ({ status: 200, body: '{"prefs":{"theme":"contrast","lang":"en"}}' }));
  const p = await servePortal(prefs.url, "vulnerable");
  try {
    for (const bad of ["not*base64", "a".repeat(6000)]) {
      const r = await p.get("login", prefsCookie(bad));
      assert.equal(r.status, 200);
      assert.deepEqual(r.setCookies, [setCookie("vulnerable", DEFAULT_COOKIE)], bad.slice(0, 20));
    }
    assert.equal(prefs.reads.length, 0);
  } finally {
    p.close();
    prefs.close();
  }
});

test("an answer that is not exactly prefs is no theme: the portal checks it too", async () => {
  const prefs = await fakePrefs(() => ({ status: 200, body: '{"prefs":{"theme":"contrast\\"><script>","lang":"en"}}' }));
  const p = await servePortal(prefs.url, "vulnerable");
  try {
    const r = await p.get("login", prefsCookie(DEFAULT_COOKIE));
    assert.doesNotMatch(r.text, /<script>|theme-contrast|data-theme/);
    assert.deepEqual(r.setCookies, [setCookie("vulnerable", DEFAULT_COOKIE)]);
  } finally {
    p.close();
    prefs.close();
  }
});

test("no preferences service: a page with the cookie answers 503 with the portal's words; busy says busy", async () => {
  const gone = await fakePrefs(() => ({ status: 200, body: "" }));
  const url = gone.url;
  gone.close();
  for (const [where, want] of [[url, MESSAGES.notRunning], [undefined, MESSAGES.notRunning]] as const) {
    const p = await servePortal(where);
    try {
      const r = await p.get("login", prefsCookie(DEFAULT_COOKIE));
      assert.equal(r.status, 503);
      assert.ok(r.text.includes(want), r.text);
    } finally {
      p.close();
    }
  }
  const busy = await fakePrefs(() => ({ status: 503, body: "busy" }));
  const p = await servePortal(busy.url);
  try {
    const r = await p.get("login", prefsCookie(DEFAULT_COOKIE));
    assert.equal(r.status, 503);
    assert.ok(r.text.includes(MESSAGES.busy), r.text);
  } finally {
    p.close();
    busy.close();
  }
});

test("the portal never follows a redirect from the preferences service: a 307 elsewhere is no service, and the other address gets no read", async () => {
  const elsewhere = await fakePrefs(() => ({ status: 200, body: '{"prefs":{"theme":"contrast","lang":"en"}}' }));
  const redirecting = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => res.writeHead(307, { location: `${elsewhere.url}${req.url ?? ""}` }).end());
  });
  redirecting.listen(0, "127.0.0.1");
  await new Promise((r) => redirecting.once("listening", r));
  const p = await servePortal(`http://127.0.0.1:${(redirecting.address() as AddressInfo).port}`, "vulnerable");
  try {
    const r = await p.get("login", prefsCookie(DEFAULT_COOKIE));
    assert.equal(r.status, 503);
    assert.ok(r.text.includes(MESSAGES.notRunning), r.text);
    assert.deepEqual(elsewhere.reads, []);
  } finally {
    p.close();
    redirecting.closeAllConnections();
    redirecting.close();
    elsewhere.close();
  }
});

test("the portal waits longer than the preferences service's worst case, from the service's own bounds", () => {
  const { slots, queue, timeoutMs } = READ_BOUNDS;
  // The last queued read waits for every read ahead of it (the running ones and the queue) and then runs itself.
  const worst = Math.ceil((slots + queue) / slots) * timeoutMs + timeoutMs;
  assert.ok(READ_TIMEOUT_MS > worst && READ_TIMEOUT_MS <= 30_000, `${READ_TIMEOUT_MS} > ${worst}`);
});

test("the account page shows the preferences form; saving it writes base64 of the chosen JSON, and refuses values off the lists", async () => {
  const prefs = await fakePrefs((_m, text) => ({ status: 200, body: JSON.stringify({ prefs: JSON.parse(text) as unknown }) }));
  const p = await servePortal(prefs.url, "fixed");
  try {
    const login = await fetch(`${p.base}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: prefsCookie(DEFAULT_COOKIE) }, body: "customer=anna.berg&secret=x" });
    assert.equal(login.status, 303);
    assert.equal(login.headers.get("location"), "account");
    const session = login.headers.getSetCookie().find((c) => c.startsWith("nordvik_portal_session="))!.split(";")[0]!;
    const cookies = `${session}; ${prefsCookie(DEFAULT_COOKIE)}`;
    const account = await p.get("account", cookies);
    assert.equal(account.status, 200);
    assert.match(account.text, /<h1>Your account<\/h1>/);
    assert.match(account.text, /<select name="theme"[^>]*>/);
    assert.match(account.text, /<select name="lang"[^>]*>/);
    const save = async (body: string) => fetch(`${p.base}/account/preferences`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookies }, body });
    const saved = await save("theme=contrast&lang=en");
    assert.equal(saved.status, 303);
    assert.equal(saved.headers.get("location"), `/v/${ID}/fixed/account?saved=1`);
    assert.deepEqual(saved.headers.getSetCookie(), [setCookie("fixed", "eyJ0aGVtZSI6ImNvbnRyYXN0IiwibGFuZyI6ImVuIn0=")]);
    const bad = await save("theme=blue&lang=en");
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.headers.getSetCookie(), []);
    const contrast = await p.get("account?saved=1", `${session}; ${prefsCookie("eyJ0aGVtZSI6ImNvbnRyYXN0IiwibGFuZyI6ImVuIn0=")}`);
    assert.match(contrast.text, /<html lang="en" class="theme-contrast"/);
    assert.doesNotMatch(contrast.text, /data-theme/);
    assert.match(contrast.text, /Preferences saved\./);
    assert.match(contrast.text, /<option value="contrast" selected>/);
    assert.match(contrast.text, /<option value="en" selected>/);
  } finally {
    p.close();
    prefs.close();
  }
});
