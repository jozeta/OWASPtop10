import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { listenOrExit } from "../../targets/portal/src/listen.ts";

test("listenOrExit logs a ready line on success and exits non-zero with a clear message when the bind fails", async () => {
  const taken = createServer();
  await new Promise<void>((resolve) => taken.listen(0, "127.0.0.1", resolve));
  const port = (taken.address() as AddressInfo).port;
  const logs: string[] = [];
  const errors: string[] = [];
  const codes: number[] = [];
  const io = { log: (m: string) => logs.push(m), error: (m: string) => errors.push(m), exit: (c: number) => void codes.push(c) };
  try {
    const failing = createServer();
    listenOrExit(failing, port, "127.0.0.1", "test portal", io);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(codes, [1]);
    assert.match(errors[0]!, new RegExp(`test portal.*127\\.0\\.0\\.1:${port}.*EADDRINUSE.*refusing to run`));
    assert.deepEqual(logs, []);
    const ok = createServer();
    listenOrExit(ok, 0, "127.0.0.1", "test portal", io);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(logs.length, 1);
    assert.deepEqual(codes, [1]);
    ok.close();
  } finally {
    taken.close();
  }
});
