// A06 imagemagick-file-read: how the converter reads an upload's body: at most `limit` bytes, and nothing when the
// client goes away before the end (so a job never starts on half an image).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import { readBody } from "../../targets/converter/src/body.ts";

/** A stand-in request: an emitter with the stream methods readBody calls. */
function request(): EventEmitter & { resume(): void; resumed: boolean } {
  const req = new EventEmitter() as EventEmitter & { resume(): void; resumed: boolean };
  req.resumed = false;
  req.resume = () => {
    req.resumed = true;
  };
  return req;
}
const asReq = (r: EventEmitter) => r as unknown as IncomingMessage;

test("a whole body under the limit is the body", async () => {
  const req = request();
  const body = readBody(asReq(req), 10);
  req.emit("data", Buffer.from("abc"));
  req.emit("data", Buffer.from("def"));
  req.emit("end");
  req.emit("close");
  assert.deepEqual(await body, Buffer.from("abcdef"));
});

test("a body over the limit is null, and the rest is read away", async () => {
  const req = request();
  const body = readBody(asReq(req), 4);
  req.emit("data", Buffer.from("abc"));
  req.emit("data", Buffer.from("def"));
  assert.equal(await body, null);
  assert.equal(req.resumed, true);
});

test("a client that goes away before the end gives null, not half a body", async () => {
  const req = request();
  const body = readBody(asReq(req), 10);
  req.emit("data", Buffer.from("abc"));
  req.emit("close");
  assert.equal(await body, null);
});

test("a stream error rejects", async () => {
  const req = request();
  const body = readBody(asReq(req), 10);
  req.emit("error", new Error("reset"));
  await assert.rejects(body, /reset/);
});
