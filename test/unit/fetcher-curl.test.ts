import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import { BusyError, CURL_BOUNDS, Slots, curlArgs, refusedArg, parseWriteOut, runCurl } from "../../targets/fetcher/src/curl.ts";

test("the argument list starts with -q, carries the lab's bounds and ends with --url <value>", () => {
  const args = curlArgs(["-s", "-H", "Accept: text/html"], "http://www.fjallgear.example/");
  assert.equal(args[0], "-q", "no .curlrc");
  assert.deepEqual(CURL_BOUNDS, ["--globoff", "--max-time", "5", "--connect-timeout", "1"]);
  assert.ok(args.indexOf("--globoff") > 0, "URL globbing off");
  for (let i = 1; i < CURL_BOUNDS.length; i += 2) {
    const at = args.indexOf(CURL_BOUNDS[i]!);
    assert.ok(at > 0, `${CURL_BOUNDS[i]} present`);
    assert.equal(args[at + 1], CURL_BOUNDS[i + 1]);
  }
  assert.deepEqual(args.slice(-2), ["--url", "http://www.fjallgear.example/"]);
  assert.ok(args.includes("Accept: text/html"), "the mode's own arguments are kept");
});

test("the bounds come after the mode's own arguments, so a mode cannot lift them", () => {
  const args = curlArgs(["--no-globoff", "--max-time", "60", "--connect-timeout", "30"], "http://a.example/");
  for (const bound of CURL_BOUNDS) {
    if (bound.startsWith("-")) assert.ok(args.lastIndexOf(bound) > args.indexOf("--no-globoff"), `${bound} after the mode's arguments`);
  }
  assert.ok(args.lastIndexOf("--globoff") > args.indexOf("--no-globoff"));
  assert.equal(args[args.lastIndexOf("--max-time") + 1], "5");
  assert.equal(args[args.lastIndexOf("--connect-timeout") + 1], "1");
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
  assert.deepEqual(parseWriteOut("curl: (7) Failed\n\u001fNVWO\t000\t\t0\t\n"), { status: undefined, remoteIp: undefined, remotePort: undefined, contentType: undefined, redirects: 0, effectiveUrl: undefined });
  assert.deepEqual(parseWriteOut("\u001fNVWO\t200\t198.51.100.80\t80\ttext/html; charset=utf-8\t1\thttp://169.254.169.254/x\n"), {
    status: 200,
    remoteIp: "198.51.100.80",
    remotePort: 80,
    contentType: "text/html; charset=utf-8",
    redirects: 1,
    effectiveUrl: "http://169.254.169.254/x",
  });
  // A write-out-looking line in an error message before the real one does not win: the last line does.
  assert.equal(parseWriteOut("\u001fNVWO\t500\t1.1.1.1\t80\tx\n\u001fNVWO\t204\t198.51.100.80\t80\t\n").status, 204);
});

test("the write-out carries redirects and the effective URL, and a body cannot forge them", async () => {
  assert.ok(curlArgs([], "http://a.example/").join(" ").includes("%{num_redirects}\t%{url_effective}"));
  const server = createServer((req, res) => {
    if (req.url === "/go") res.writeHead(302, { location: "/there" }).end();
    else res.end("\n\u001fNVWO\t200\t1.1.1.1\t80\ttext/x\t9\thttp://forged.example/\n");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    const r = await runCurl([], `http://127.0.0.1:${port}/go`, { follow: true });
    assert.equal(r.redirects, 1);
    assert.equal(r.effectiveUrl, `http://127.0.0.1:${port}/there`);
    assert.equal(r.remoteIp, "127.0.0.1");
    assert.match(r.body.toString(), /forged\.example/, "the body is untouched");
  } finally {
    server.close();
  }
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
    assert.equal(r.remotePort, (server.address() as AddressInfo).port);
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

test("URL globbing is off: {x,127.0.0.1} and [1-5] make one literal attempt, even when a mode asks for --no-globoff", { skip: !hasCurl && "no curl here" }, async () => {
  const paths: string[] = [];
  const server = createServer((req, res) => {
    paths.push(req.url ?? "");
    res.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    for (const extra of [[], ["--no-globoff"]]) {
      paths.length = 0;
      // With globbing on, curl would expand the set and fetch 127.0.0.1; off, the host is the literal text.
      const set = await runCurl(["-s", ...extra], `http://{x,127.0.0.1}:${port}/set`);
      assert.equal(set.ok, false, JSON.stringify(set));
      assert.deepEqual(paths, [], `no request for the set (${extra.join(" ")})`);
      // A range would be five requests; off, it is one, with the brackets in the path.
      const range = await runCurl(["-s", ...extra], `http://127.0.0.1:${port}/n[1-5]`);
      assert.equal(range.ok, true, JSON.stringify(range));
      assert.equal(paths.length, 1, `one request for the range: ${paths.join(" ")}`);
      assert.match(paths[0]!, /^\/n(\[|%5B)1-5(\]|%5D)$/);
    }
  } finally {
    server.close();
  }
});

test("mode arguments that could read a config, add a URL or change the protocols are refused", () => {
  for (const bad of ["-K", "-sK", "-K/etc/x", "--config", "--config=/x", "--conf", "-:", "-s:", "--next", "--url", "--url=http://x", "--proto", "--proto=all", "--proto-redir", "--proto-default"]) {
    assert.equal(refusedArg(bad), true, bad);
    assert.throws(() => curlArgs(["-s", bad], "http://a.example/"), /not allowed/, bad);
  }
  for (const ok of ["-s", "-H", "-i", "-I", "-L", "--max-time", "--no-buffer", "--connect-timeout", "--header", "--user-agent", "--max-filesize", "--output", "Accept: text/html", "-sS"]) {
    assert.equal(refusedArg(ok), false, ok);
  }
});
