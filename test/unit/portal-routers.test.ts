import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import type { Router } from "express";
import type pg from "pg";
import { createPortal } from "../../targets/portal/src/account.ts";
import type { ModeFactory, PortalDeps } from "../../targets/portal/src/variants/index.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";
import type { Mode } from "../../packages/trace/src/types.ts";

// The portal's lesson routers against a stand-in database: sign-in answers from `users`, every other
// query from `answer` (which may throw, as a database that is down does).

// Express's default error handler logs the stack unless the env is "test"; the CR1 test expects that error.
process.env["NODE_ENV"] = "test";

type Answer = (sql: string, params: unknown[]) => unknown[];

const USERS: Record<string, { id: number; username: string; role: string }> = {
  "erik.lund": { id: 2, username: "erik.lund", role: "customer" },
  admin: { id: 1, username: "admin", role: "admin" },
};

function fakeDb(answer: Answer): pg.Pool {
  return {
    query: async (sql: string, params: unknown[] = []) => {
      // The shared password check (any password works here).
      if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) {
        const user = USERS[String(params[0])];
        return { rows: user ? [{ ...user, email: `${user.username}@nordvik.example` }] : [], rowCount: user ? 1 : 0 };
      }
      const rows = answer(sql, params);
      return { rows, rowCount: rows.length };
    },
  } as unknown as pg.Pool;
}

const settingsRows: Answer = (sql) => (sql.includes("FROM customer_settings") ? [{ einvoice_email: "erik.lund@nordvik.example", refund_iban: "SE35 5000 0000 0549 1000 0003" }] : []);

async function serve(router: Router, base: string): Promise<{ url: string; close: () => void }> {
  const app = express();
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(base, router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`, close: () => server.close() };
}

async function mount(variant: string, mode: Mode, answer: Answer) {
  const factory = VARIANTS[variant]?.[mode] as ModeFactory;
  const deps: PortalDeps = { db: fakeDb(answer), trace: () => {}, variant, mode };
  return serve(factory(deps), `/v/${variant}/${mode}`);
}

async function signIn(url: string, who: string): Promise<{ cookie: string; location: string }> {
  const res = await fetch(`${url}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ customer: who, secret: "x" }),
  });
  assert.equal(res.status, 303);
  const cookie = res.headers.getSetCookie()[0]!.split(";")[0]!;
  return { cookie, location: res.headers.get("location") ?? "" };
}

test("CR1: a refund body the parser refuses, while the database is down, is a 500, not a crash", async () => {
  let down = false;
  const s = await mount("csrf-auto-post", "naive", (sql, params) => {
    if (down) throw new Error("connection refused");
    return settingsRows(sql, params);
  });
  try {
    const { cookie } = await signIn(s.url, "erik.lund");
    down = true;
    // Over the naive parser's 2 kB limit, as a form: the refusal draws the Account page, which needs the database.
    const res = await fetch(`${s.url}/account/refund`, {
      method: "POST",
      headers: { cookie, "content-type": "text/plain" },
      body: "x".repeat(4096),
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(res.status, 500);
  } finally {
    s.close();
  }
});

test("CR2: the fixed e-invoice refusal page carries no CSRF token", async () => {
  const s = await mount("csrf-get", "fixed", settingsRows);
  try {
    const { cookie } = await signIn(s.url, "erik.lund");
    const account = await (await fetch(`${s.url}/account`, { headers: { cookie } })).text();
    assert.match(account, /<input type="hidden" name="csrf" value="[0-9a-f]{64}">/, "the Account page's own form has it");
    for (const headers of [{ cookie }, { cookie, origin: "http://127.0.0.1:8091" }, { cookie, origin: "http://127.0.0.1:8082" }] as Record<string, string>[]) {
      const res = await fetch(`${s.url}/account/einvoice`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email: "billing@nordvik-outlet.example" }),
      });
      const text = await res.text();
      assert.equal(res.status, 403, text);
      assert.match(text, /<h1>Account<\/h1>/);
      assert.doesNotMatch(text, /[0-9a-f]{64}/, "no token on a refusal");
    }
  } finally {
    s.close();
  }
});

test("CR5: without a target from loginNext, a sign-in lands on the role's page", async () => {
  for (const [loginNext, who, expected] of [
    [() => undefined, "admin", "admin"],
    [() => undefined, "erik.lund", "invoices"],
    [() => "overview", "erik.lund", "overview"],
  ] as const) {
    const deps: PortalDeps = { db: fakeDb(() => []), trace: () => {}, variant: "x", mode: "fixed" };
    const s = await serve(createPortal(deps, { loginNext }).router, "/v/x/fixed");
    try {
      assert.equal((await signIn(s.url, who)).location, expected, `${who}`);
    } finally {
      s.close();
    }
  }
});

test("CR5: the open-redirect modes send an admin without a usable next to the back office", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const s = await mount("open-redirect", mode, () => []);
    try {
      assert.equal((await signIn(s.url, "admin")).location, "admin", mode);
      assert.equal((await signIn(s.url, "erik.lund")).location, "invoices", mode);
    } finally {
      s.close();
    }
  }
});
