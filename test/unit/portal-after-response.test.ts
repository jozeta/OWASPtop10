import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Response } from "express";
import { afterResponse } from "../../targets/portal/src/account.ts";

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
