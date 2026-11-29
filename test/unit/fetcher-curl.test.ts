import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import { BusyError, CURL_BOUNDS, Slots, curlArgs, parseWriteOut, runCurl } from "../../targets/fetcher/src/curl.ts";

test("the argument list starts with -q, carries the lab's bounds and ends with --url <value>", () => {
  const args = curlArgs(["-s", "-H", "Accept: text/html"], "http://www.fjallgear.example/");
  assert.equal(args[0], "-q", "no .curlrc");
  assert.deepEqual(CURL_BOUNDS, ["--max-time", "5", "--connect-timeout", "1"]);
  for (let i = 0; i < CURL_BOUNDS.length; i += 2) {
    const at = args.indexOf(CURL_BOUNDS[i]!);
    assert.ok(at > 0, `${CURL_BOUNDS[i]} present`);
    assert.equal(args[at + 1], CURL_BOUNDS[i + 1]);
  }
  assert.deepEqual(args.slice(-2), ["--url", "http://www.fjallgear.example/"]);
  assert.ok(args.includes("Accept: text/html"), "the mode's own arguments are kept");
});

test("a URL that starts with - stays a URL", () => {
  const args = curlArgs([], "-o/tmp/x");
  assert.deepEqual(args.slice(-2), ["--url", "-o/tmp/x"]);
  assert.equal(args.filter((a) => a === "-o/tmp/x").length, 1);
});

test("-L --max-redirs 5 only with follow", () => {
  const plain = curlArgs([], "http://a.example/");
  assert.ok(!plain.includes("-L") && !plain.includes("--max-redirs"), plain.join(" "));
  const follow = curlArgs([], "http://a.example/", { follow: true });
  const at = follow.indexOf("-L");
  assert.ok(at > 0);
  assert.deepEqual(follow.slice(at, at + 3), ["-L", "--max-redirs", "5"]);
});

test("the status, type and remote address come from the write-out line on stderr, not the body", () => {
  assert.deepEqual(parseWriteOut("curl: (7) Failed\n\u001fNVWO\t000\t\t\n"), { status: undefined, remoteIp: undefined, contentType: undefined });
  assert.deepEqual(parseWriteOut("\u001fNVWO\t200\t198.51.100.80\ttext/html; charset=utf-8\n"), {
    status: 200,
    remoteIp: "198.51.100.80",
    contentType: "text/html; charset=utf-8",
  });
  // A write-out-looking line in an error message before the real one does not win: the last line does.
  assert.equal(parseWriteOut("\u001fNVWO\t500\t1.1.1.1\tx\n\u001fNVWO\t204\t198.51.100.80\t\n").status, 204);
});

test("Slots runs at most 4 at once, queues 32 and refuses the next with BusyError", async () => {
  const slots = new Slots(4, 32);
  let running = 0;
  let peak = 0;
  const releases: (() => void)[] = [];
  const job = () =>
    slots.run(
      () =>
        new Promise<void>((resolve) => {
          running++;
          peak = Math.max(peak, running);
          releases.push(() => {
            running--;
            resolve();
          });
        }),
    );
  const jobs = Array.from({ length: 36 }, job);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(running, 4, "four run");
  assert.equal(slots.queued, 32, "thirty-two wait");
  await assert.rejects(job(), BusyError, "the 33rd queued request is refused");
  while (releases.length || running) {
    releases.shift()?.();
    await new Promise((r) => setTimeout(r, 1));
  }
  await Promise.all(jobs);
  assert.equal(peak, 4);
  assert.equal(slots.queued, 0);
});

const hasCurl = (() => {
  try {
    execFileSync("curl", ["--version"]);
    return true;
  } catch {
    return false;
  }
})();

test("runCurl returns the body, status, type and remote address of a real request", { skip: !hasCurl && "no curl here" }, async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("NVWO-looking body\n\u001fNVWO\t999\t6.6.6.6\tlies\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const r = await runCurl(["-s"], `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.status, 200);
    assert.equal(r.contentType, "text/plain");
    assert.equal(r.remoteIp, "127.0.0.1");
    assert.equal(r.body.toString(), "NVWO-looking body\n\u001fNVWO\t999\t6.6.6.6\tlies\n", "the body is untouched");
  } finally {
    server.close();
  }
});

test("runCurl reports a failed connection", { skip: !hasCurl && "no curl here" }, async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const r = await runCurl(["-s", "-S"], `http://127.0.0.1:${port}/`);
  assert.equal(r.ok, false);
  assert.equal(r.status, undefined);
  assert.match(r.error ?? "", /connect|refused|\(7\)/i);
});

test("runCurl kills the child past 1 MiB", { skip: !hasCurl && "no curl here" }, async () => {
  const server = createServer((_req, res) => res.end(Buffer.alloc(2 * 1024 * 1024, 0x61)));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const r = await runCurl(["-s"], `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    assert.equal(r.ok, false);
    assert.equal(r.error, "too large");
    assert.ok(r.body.length <= 1024 * 1024, `${r.body.length}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
