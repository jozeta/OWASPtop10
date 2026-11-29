import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Response } from "express";
import { afterResponse } from "../../targets/portal/src/account.ts";
import { mailBreachNotice } from "../../targets/portal/src/variants/credential-stuffing/stuffing.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";

// The reset code's mail goes out once the answer has left: on `finish`, or on `close` when the client
// went away first, and never twice.

const fakeRes = () => new EventEmitter() as unknown as Response;

test("afterResponse runs once on finish, even when close follows", () => {
  const res = fakeRes();
  let calls = 0;
  afterResponse(res, () => calls++);
  assert.equal(calls, 0, "not before the answer");
  res.emit("finish");
  res.emit("close");
  assert.equal(calls, 1);
});

test("afterResponse runs on close when the client disconnects before finish", () => {
  const res = fakeRes();
  let calls = 0;
  afterResponse(res, () => calls++);
  res.emit("close");
  res.emit("finish");
  assert.equal(calls, 1);
});

test("CR2: the breach notice is mailed when the client leaves before the answer finishes", async () => {
  const got: string[] = [];
  const mail = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push(body);
      res.writeHead(202).end("{}");
    });
  });
  mail.listen(0, "127.0.0.1");
  await new Promise((r) => mail.once("listening", r));
  process.env["MAIL_URL"] = `http://127.0.0.1:${(mail.address() as AddressInfo).port}/api/messages`;
  try {
    const res = fakeRes();
    const deps = { db: undefined as unknown as PortalDeps["db"], trace: () => {}, variant: "credential-stuffing", mode: "fixed" as const };
    mailBreachNotice(deps, res, { id: 4, username: "sofia.nyman", role: "customer", email: "sofia.nyman@nordvik.example" });
    // The client went away: `finish` never comes.
    res.emit("close");
    const deadline = Date.now() + 2000;
    while (got.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(got.length, 1, "sent once, on close");
    assert.match(got[0]!, /sofia\.nyman@nordvik\.example/);
  } finally {
    delete process.env["MAIL_URL"];
    mail.close();
  }
});

test("CR2: the A07 lessons mail after the answer through afterResponse, never on finish alone", async () => {
  for (const file of ["credential-stuffing/stuffing.ts", "predictable-reset-token/reset-link.ts"]) {
    const src = await readFile(new URL(`../../targets/portal/src/variants/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /\.once\("finish"/, file);
    assert.match(src, /afterResponse\(res, /, file);
  }
});
