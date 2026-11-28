import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import type pg from "pg";
import { askForCode, codeRouter } from "../../targets/portal/src/variants/mfa-code-brute-force/code.ts";
import type { CheckCode } from "../../targets/portal/src/variants/mfa-code-brute-force/code.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";

// The mfa-code-brute-force plumbing against a stand-in database: done() lands only a session whose
// code is still pending, so a right guess that finishes after a parallel guess ended the sign-in
// never answers 303.

const deps: PortalDeps = {
  db: { query: async () => ({ rows: [{ email: "erik.lund@nordvik.example" }], rowCount: 1 }) } as unknown as pg.Pool,
  trace: () => {},
  variant: "mfa-code-brute-force",
  mode: "fixed",
};
const ERIK = { id: 2, username: "erik.lund", role: "customer", email: "erik.lund@nordvik.example" };

const servers: Array<{ close(): void }> = [];
after(() => {
  for (const s of servers) s.close();
});

async function serve(check: CheckCode): Promise<string> {
  const router = codeRouter(deps, { digits: 6, check, signIn: async (_req, res, kit) => askForCode(kit, res, ERIK) });
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use("/v/mfa-code-brute-force/fixed", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/mfa-code-brute-force/fixed`;
}

async function pending(url: string): Promise<string> {
  const r = await fetch(`${url}/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ customer: "erik.lund", secret: "x" }) });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), "login/code");
  return r.headers.getSetCookie()[0]!.split(";")[0]!;
}
const post = (url: string, cookie: string) => fetch(`${url}/login/code`, { method: "POST", redirect: "manual", headers: { cookie }, body: new URLSearchParams({ code: "123456" }) });

test("done() promotes a pending session and lands on the invoices", async () => {
  const url = await serve(async (_req, _res, ctx) => ctx.done());
  const cookie = await pending(url);
  const r = await post(url, cookie);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), "/v/mfa-code-brute-force/fixed/invoices");
  assert.equal((await fetch(`${url}/invoices`, { redirect: "manual", headers: { cookie } })).status, 200);
});

test("done() after the sign-in was ended (a parallel guess) answers the ended page, not 303", async () => {
  const url = await serve(async (_req, _res, ctx) => {
    ctx.sessions.destroy(ctx.token);
    ctx.done();
  });
  const cookie = await pending(url);
  const r = await post(url, cookie);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Your sign-in has ended\. Sign in again\./);
  assert.equal((await fetch(`${url}/invoices`, { redirect: "manual", headers: { cookie } })).status, 303);
});
