import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import type { AddressInfo } from "node:net";
import { errorAnswer } from "../../targets/shop/src/error-answer.ts";

// The shop's and the portal's last error handler (lab plumbing, the same in every mode): Express's own final
// handler would replace the Content-Security-Policy (and so frame-ancestors). It answers like finalhandler
// otherwise: err.status or err.statusCode, err.headers, and no Content-Encoding or Content-Range left over.

test("the shop and the portal carry the same error-answer.ts", () => {
  const shop = readFileSync(new URL("../../targets/shop/src/error-answer.ts", import.meta.url), "utf8");
  const portal = readFileSync(new URL("../../targets/portal/src/error-answer.ts", import.meta.url), "utf8");
  assert.equal(portal, shop);
});

async function answer(err: unknown, before: (res: Response) => void = () => {}) {
  const app = express();
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Content-Security-Policy", "frame-ancestors http://127.0.0.1:8080");
    before(res);
    next(err);
  });
  app.use((e: unknown, _req: Request, res: Response, next: NextFunction) => errorAnswer(e, res, next, () => {}));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    return { status: r.status, headers: r.headers, text: await r.text() };
  } finally {
    server.close();
  }
}

test("status from err.status, else err.statusCode, else 500; only 4xx and 5xx count", async () => {
  assert.equal((await answer(Object.assign(new Error("x"), { status: 413 }))).status, 413);
  const byCode = await answer(Object.assign(new Error("x"), { statusCode: 415 }));
  assert.equal(byCode.status, 415);
  assert.equal(byCode.text, "Unsupported Media Type");
  assert.equal((await answer(Object.assign(new Error("x"), { status: 302 }))).status, 500);
  const plain = await answer(new Error("secret detail"));
  assert.equal(plain.status, 500);
  assert.equal(plain.text, "Internal Server Error");
});

test("err.headers are set, the CSP stays the site's, and a body's encoding or range set before is removed", async () => {
  const r = await answer(Object.assign(new Error("x"), { status: 405, headers: { Allow: "GET", "Content-Security-Policy": "default-src *" } }), (res) => {
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Content-Range", "bytes 0-1/2");
  });
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "GET");
  assert.equal(r.headers.get("content-security-policy"), "frame-ancestors http://127.0.0.1:8080");
  assert.equal(r.headers.get("content-encoding"), null);
  assert.equal(r.headers.get("content-range"), null);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.match(r.headers.get("content-type") ?? "", /^text\/plain/);
  // Headers of an error with no status of its own are not used (as finalhandler does).
  const noStatus = await answer(Object.assign(new Error("x"), { headers: { "X-Leak": "1" } }));
  assert.equal(noStatus.headers.get("x-leak"), null);
});
