import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { blockedReason, getPinned, pinnedLookup, resolveChecked, unsafePinForTests } from "../../targets/fetcher/src/guard.ts";
import type { LookupAll } from "../../targets/fetcher/src/guard.ts";

// Every address a Fixed mode must never connect to (R7), with the reason it is refused.
const BLOCKED: [ip: string, reason: string][] = [
  ["127.0.0.1", "loopback"],
  ["127.255.255.254", "loopback"],
  ["10.69.0.20", "private"],
  ["10.0.0.1", "private"],
  ["169.254.169.254", "link-local"],
  ["172.16.0.1", "private"],
  ["172.31.255.255", "private"],
  ["192.168.1.1", "private"],
  ["100.64.0.1", "shared (CGNAT)"],
  ["100.127.255.255", "shared (CGNAT)"],
  ["0.0.0.0", "unspecified"],
  ["0.1.2.3", "unspecified"],
  ["192.0.0.8", "reserved"],
  ["198.18.0.1", "reserved"],
  ["198.19.255.255", "reserved"],
  ["224.0.0.1", "multicast"],
  ["239.255.255.250", "multicast"],
  ["240.0.0.1", "reserved"],
  ["255.255.255.255", "reserved"],
  // The other two documentation ranges: nothing in the lab lives there, so only TEST-NET-2 is open.
  ["192.0.2.1", "documentation"],
  ["203.0.113.7", "documentation"],
  ["::1", "loopback"],
  ["::", "unspecified"],
  ["fe80::1", "link-local"],
  ["fc00::1", "private"],
  ["fd12:3456::1", "private"],
  ["fec0::1", "site-local"],
  ["ff02::1", "multicast"],
  ["100::1", "reserved"],
  ["2001::1", "reserved"],
  ["2001:db8::1", "documentation"],
  ["::ffff:7f00:1", "loopback"],
  ["::ffff:127.0.0.1", "loopback"],
  ["::FFFF:127.0.0.1", "loopback"],
  ["::ffff:169.254.169.254", "link-local"],
  ["::ffff:a45:14", "private"],
  ["0:0:0:0:0:ffff:7f00:0001", "loopback"],
  ["::127.0.0.1", "reserved"],
  ["::a9fe:a9fe", "reserved"],
  ["64:ff9b::a9fe:a9fe", "reserved"],
  ["64:ff9b:1::1", "reserved"],
  ["2002:7f00:1::", "reserved"],
  ["2002:a9fe:a9fe::1", "reserved"],
  ["[::1]", "loopback"],
];

test("blockedReason refuses every private, loopback, link-local, CGNAT, multicast, unspecified and reserved address", () => {
  for (const [ip, reason] of BLOCKED) assert.equal(blockedReason(ip), reason, ip);
});

test("blockedReason allows the stand-in internet (TEST-NET-2) and a public address", () => {
  for (const ip of ["198.51.100.80", "198.51.100.20", "93.184.216.34", "1.1.1.1", "2606:4700:4700::1111", "::ffff:198.51.100.80"]) {
    assert.equal(blockedReason(ip), null, ip);
  }
});

test("blockedReason refuses anything that is not a plain address", () => {
  for (const s of ["", "localhost", "2130706433", "0x7f000001", "0177.0.0.1", "127.1", "1.2.3", "1.2.3.4.5", "fe80::1%eth0", "::ffff:1.2.3.4.5", " 1.1.1.1"]) {
    assert.equal(blockedReason(s), "not an address", JSON.stringify(s));
  }
});

test("WHATWG URL turns decimal, hex, octal and short IPv4 forms into 127.0.0.1, which is then blocked", () => {
  for (const u of ["http://2130706433/", "http://0x7f000001/", "http://0177.0.0.1/", "http://017700000001/", "http://127.1/", "http://0x7f.1/", "http://127.0.0.1./"]) {
    const host = new URL(u).hostname;
    assert.equal(host, "127.0.0.1", u);
    assert.equal(blockedReason(host), "loopback", u);
  }
  // IPv6 literals keep their brackets in `hostname` and are normalised to the compressed form.
  assert.equal(new URL("http://[0:0:0:0:0:ffff:127.0.0.1]/").hostname, "[::ffff:7f00:1]");
  assert.equal(blockedReason(new URL("http://[0:0:0:0:0:ffff:127.0.0.1]/").hostname), "loopback");
  assert.equal(blockedReason(new URL("http://[::ffff:169.254.169.254]/").hostname), "link-local");
});

/** A stub resolver that answers from a script, one answer list per call, and counts the calls. */
function stub(...answers: string[][]): LookupAll & { calls: string[] } {
  const calls: string[] = [];
  const fn = async (host: string) => {
    calls.push(host);
    const list = answers[Math.min(calls.length - 1, answers.length - 1)] ?? [];
    return list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }) as const);
  };
  return Object.assign(fn, { calls });
}

test("resolveChecked pins the first answer when every answer is allowed", async () => {
  const lookup = stub(["198.51.100.80", "198.51.100.81"]);
  assert.deepEqual(await resolveChecked("www.fjallgear.example", lookup), { address: "198.51.100.80", family: 4 });
  assert.deepEqual(lookup.calls, ["www.fjallgear.example"]);
});

test("resolveChecked refuses a name when any answer is blocked", async () => {
  const r = await resolveChecked("mixed.example", stub(["198.51.100.80", "10.69.0.20"]));
  assert.ok("refused" in r, JSON.stringify(r));
  assert.match(r.refused, /10\.69\.0\.20/);
  assert.match(r.refused, /private/);
  const v6 = await resolveChecked("mixed6.example", stub(["198.51.100.80", "::ffff:127.0.0.1"]));
  assert.ok("refused" in v6, JSON.stringify(v6));
});

test("resolveChecked refuses a name with no answer or a failed lookup", async () => {
  assert.ok("refused" in (await resolveChecked("empty.example", stub([]))));
  const failing: LookupAll = async () => {
    throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
  };
  const r = await resolveChecked("nowhere.example", failing);
  assert.ok("refused" in r);
  assert.match(r.refused, /does not resolve/);
});

test("resolveChecked checks an address literal itself and never asks the resolver", async () => {
  const lookup = stub(["198.51.100.80"]);
  assert.deepEqual(await resolveChecked("198.51.100.80", lookup), { address: "198.51.100.80", family: 4 });
  assert.ok("refused" in (await resolveChecked("169.254.169.254", lookup)));
  assert.ok("refused" in (await resolveChecked("[::ffff:7f00:1]", lookup)));
  assert.deepEqual(await resolveChecked("[2606:4700:4700::1111]", lookup), { address: "2606:4700:4700::1111", family: 6 });
  assert.deepEqual(lookup.calls, [], "no lookup for a literal");
});

test("resolveChecked refuses a resolver answer that is not an address", async () => {
  const r = await resolveChecked("odd.example", stub(["2130706433"]));
  assert.ok("refused" in r, JSON.stringify(r));
});

/** A local HTTP server for getPinned; `handler` decides each answer. */
async function serve(handler: Parameters<typeof createServer>[1]): Promise<{ server: Server; port: number }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: (server.address() as AddressInfo).port };
}
const close = (server: Server) => {
  server.closeAllConnections();
  return new Promise<void>((resolve) => server.close(() => resolve()));
};
const OPTS = { timeoutMs: 3000, maxBytes: 64 * 1024 };
// The local test servers live on loopback, which resolveChecked never pins: a pin minted for tests only.
const LOCAL = unsafePinForTests("127.0.0.1");

test("getPinned accepts only a pin resolveChecked issued, and an issued pin cannot be changed", async () => {
  await assert.rejects(getPinned(new URL("http://x.invalid/"), { address: "127.0.0.1", family: 4 }, OPTS), /pin/);
  await assert.rejects(getPinned(new URL("http://x.invalid/"), { ...LOCAL }, OPTS), /pin/, "a copy is not the issued pin");
  const pin = await resolveChecked("www.fjallgear.example", stub(["198.51.100.80"]));
  assert.ok("address" in pin);
  assert.throws(() => {
    (pin as { address: string }).address = "127.0.0.1";
  }, TypeError);
  assert.equal(pin.address, "198.51.100.80");
});

test("unsafePinForTests refuses to run outside the node test runner", () => {
  const saved = process.env["NODE_TEST_CONTEXT"];
  delete process.env["NODE_TEST_CONTEXT"];
  try {
    assert.throws(() => unsafePinForTests("127.0.0.1"), /unit tests only/);
  } finally {
    if (saved !== undefined) process.env["NODE_TEST_CONTEXT"] = saved;
  }
  assert.equal(unsafePinForTests("127.0.0.1").address, "127.0.0.1");
});

test("only guard.ts and the tests use unsafePinForTests", () => {
  const dir = new URL("../../targets/fetcher/src/", import.meta.url);
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  assert.ok(files.length > 3);
  for (const f of files) {
    if (f === "guard.ts") continue;
    assert.doesNotMatch(readFileSync(new URL(f, dir), "utf8"), /unsafePinForTests/, f);
  }
});

test("a header Node refuses is an error answer, and nothing throws later (the worker survives)", async () => {
  const uncaught: unknown[] = [];
  const onUncaught = (e: unknown) => uncaught.push(e);
  process.on("uncaughtException", onUncaught);
  try {
    const r = await getPinned(new URL("http://hooks.invalid:9/"), LOCAL, { ...OPTS, timeoutMs: 200, headers: { "x-customer": "Žofia 😀" } });
    assert.deepEqual(r, { error: "connect" });
    // Past the timeout: the timer must not fire on a request that was never made.
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(uncaught, []);
  } finally {
    process.off("uncaughtException", onUncaught);
  }
});

test("a rebinding resolver is asked once per hop and the socket connects to the pinned address", async () => {
  // The name answers a public address first and a private one after: a DNS rebinding attempt.
  const lookup = stub(["198.51.100.80"], ["127.0.0.1"]);
  const first = await resolveChecked("rebind.invalid", lookup);
  assert.deepEqual(first, { address: "198.51.100.80", family: 4 });
  assert.equal(lookup.calls.length, 1, "one lookup for the first hop");
  // The next hop asks again, and the private answer is refused before any connection.
  const second = await resolveChecked("rebind.invalid", lookup);
  assert.ok("refused" in second, JSON.stringify(second));
  assert.equal(lookup.calls.length, 2, "one lookup per hop");

  // getPinned connects to the pin it is given and never resolves the name: `.invalid` never resolves,
  // so a request that arrives proves that the pin, not DNS, chose the address.
  const { server, port } = await serve((req, res) => {
    res.end(JSON.stringify({ local: req.socket.localAddress, host: req.headers.host }));
  });
  try {
    const r = await getPinned(new URL(`http://rebind.invalid:${port}/x`), LOCAL, OPTS);
    assert.ok("status" in r, JSON.stringify(r));
    assert.equal(r.status, 200);
    const seen = JSON.parse(r.body.toString()) as { local: string; host: string };
    assert.equal(seen.local.replace(/^::ffff:/, ""), "127.0.0.1", "the socket went to the pinned address");
    assert.equal(seen.host, `rebind.invalid:${port}`, "the Host header is the URL's");
    assert.equal(lookup.calls.length, 2, "getPinned asked no resolver");
  } finally {
    await close(server);
  }
});

test("the pinned lookup answers both the single-address and the all-addresses callback forms, whatever it is asked", async () => {
  const lookup = pinnedLookup({ address: "198.51.100.80", family: 4 });
  const one = await new Promise((resolve, reject) =>
    lookup("anything.invalid", {}, (err, address, family) => (err ? reject(err) : resolve([address, family]))),
  );
  assert.deepEqual(one, ["198.51.100.80", 4]);
  const all = await new Promise((resolve, reject) =>
    lookup("anything.invalid", { all: true }, (err, list) => (err ? reject(err) : resolve(list))),
  );
  assert.deepEqual(all, [{ address: "198.51.100.80", family: 4 }]);
  // The options argument may be left out, as dns.lookup allows.
  const bare = await new Promise((resolve) => lookup("x.invalid", (_err: unknown, address: unknown) => resolve(address)));
  assert.equal(bare, "198.51.100.80");
});

test("getPinned returns a redirect's Location and never follows it", async () => {
  let hits = 0;
  const { server, port } = await serve((req, res) => {
    hits++;
    if (req.url === "/go") return void res.writeHead(302, { Location: `http://127.0.0.1:${port}/landed` }).end();
    res.end("landed");
  });
  try {
    const r = await getPinned(new URL(`http://partner.invalid:${port}/go`), LOCAL, OPTS);
    assert.ok("status" in r, JSON.stringify(r));
    assert.equal(r.status, 302);
    assert.equal(r.location, `http://127.0.0.1:${port}/landed`);
    assert.equal(hits, 1, "the Location was not requested");
  } finally {
    await close(server);
  }
});

test("getPinned sends a POST with its headers and body", async () => {
  const { server, port } = await serve((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => res.end(JSON.stringify({ method: req.method, type: req.headers["content-type"], body })));
  });
  try {
    const r = await getPinned(new URL(`http://hooks.invalid:${port}/nordvik`), LOCAL, {
      ...OPTS,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"event":"test"}',
    });
    assert.ok("status" in r, JSON.stringify(r));
    assert.deepEqual(JSON.parse(r.body.toString()), { method: "POST", type: "application/json", body: '{"event":"test"}' });
  } finally {
    await close(server);
  }
});

test("getPinned times out within 3.5 s on a server that never answers", async () => {
  const { server, port } = await serve(() => undefined);
  try {
    const started = Date.now();
    const r = await getPinned(new URL(`http://slow.invalid:${port}/`), LOCAL, OPTS);
    const ms = Date.now() - started;
    assert.deepEqual(r, { error: "timeout" });
    assert.ok(ms >= 2900 && ms < 3500, `${ms} ms`);
  } finally {
    await close(server);
  }
});

test("getPinned times out on a body that trickles past the deadline", async () => {
  const { server, port } = await serve((_req, res) => {
    res.writeHead(200);
    const t = setInterval(() => res.write("."), 200);
    res.on("close", () => clearInterval(t));
  });
  try {
    const started = Date.now();
    const r = await getPinned(new URL(`http://trickle.invalid:${port}/`), LOCAL, { ...OPTS, timeoutMs: 1000 });
    assert.deepEqual(r, { error: "timeout" });
    assert.ok(Date.now() - started < 1500);
  } finally {
    await close(server);
  }
});

test("getPinned answers too-large for 2 MiB with a 64 KiB cap, with or without a Content-Length", async () => {
  const big = Buffer.alloc(2 * 1024 * 1024, 0x61);
  for (const withLength of [true, false]) {
    const { server, port } = await serve((_req, res) => {
      if (withLength) res.setHeader("Content-Length", big.length);
      res.end(big);
    });
    try {
      const r = await getPinned(new URL(`http://huge.invalid:${port}/`), LOCAL, OPTS);
      assert.deepEqual(r, { error: "too-large" }, `Content-Length ${withLength}`);
    } finally {
      await close(server);
    }
  }
  // Exactly at the cap is fine.
  const { server, port } = await serve((_req, res) => res.end(Buffer.alloc(64 * 1024, 0x62)));
  try {
    const r = await getPinned(new URL(`http://fits.invalid:${port}/`), LOCAL, OPTS);
    assert.ok("status" in r && r.body.length === 64 * 1024, JSON.stringify("status" in r ? r.body.length : r));
  } finally {
    await close(server);
  }
});

test("getPinned answers connect when nothing listens", async () => {
  const { server, port } = await serve(() => undefined);
  await close(server);
  assert.deepEqual(await getPinned(new URL(`http://gone.invalid:${port}/`), LOCAL, OPTS), { error: "connect" });
});

test("getPinned refuses a scheme other than http and https, and userinfo is never sent", async () => {
  await assert.rejects(getPinned(new URL("file:///etc/passwd"), LOCAL, OPTS), /scheme/);
  await assert.rejects(getPinned(new URL("gopher://x.invalid:6379/_PING"), LOCAL, OPTS), /scheme/);
  const { server, port } = await serve((req, res) => res.end(String(req.headers.authorization ?? "none")));
  try {
    const r = await getPinned(new URL(`http://user:pw@creds.invalid:${port}/`), LOCAL, OPTS);
    assert.ok("status" in r);
    assert.equal(r.body.toString(), "none");
  } finally {
    await close(server);
  }
});
