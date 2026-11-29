import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveChecked } from "../../targets/fetcher/src/guard.ts";
import type { LookupAll, PinnedOptions, PinnedResponse } from "../../targets/fetcher/src/guard.ts";
import { MAX_HOPS, safeFetch } from "../../targets/fetcher/src/safe-fetch.ts";
import type { SafeFetchPolicy } from "../../targets/fetcher/src/safe-fetch.ts";

const POLICY: SafeFetchPolicy = { hosts: ["www.fjallgear.example", "www.ledgerly.example"], maxBytes: 65536 };
const ANSWERS: Record<string, string> = { "www.fjallgear.example": "198.51.100.80", "www.ledgerly.example": "198.51.100.80" };

/** The real resolveChecked over a scripted DNS, and a scripted server: `script` answers the n-th request. */
function rig(script: (n: number, url: URL) => PinnedResponse, dns: Record<string, string> = ANSWERS) {
  const requests: { url: string; address: string; opts: PinnedOptions }[] = [];
  const lookup: LookupAll = async (host) => {
    const a = dns[host];
    if (!a) throw new Error("ENOTFOUND");
    return [{ address: a, family: a.includes(":") ? 6 : 4 }];
  };
  return {
    requests,
    deps: {
      resolve: (host: string) => resolveChecked(host, lookup),
      get: async (url: URL, pin: { address: string }, opts: PinnedOptions) => {
        requests.push({ url: url.href, address: pin.address, opts });
        return script(requests.length, url);
      },
    },
  };
}
const page = (body = "<title>t</title>"): PinnedResponse => ({ status: 200, headers: { "content-type": "text/html" }, body: Buffer.from(body) });
const redirect = (location: string, status = 302): PinnedResponse => ({ status, headers: { location }, location, body: Buffer.alloc(0) });
const run = (url: string, r: ReturnType<typeof rig>, policy = POLICY) => safeFetch(new URL(url), policy, r.deps as never);
const refusedWhy = (res: Awaited<ReturnType<typeof run>>) => (res.kind === "refused" ? res.trace.map((t) => t.detail).join(" | ") : `not refused: ${res.kind}`);

test("an allowlisted URL is fetched from the pinned address and its page returned", async () => {
  const r = rig(() => page("hello"));
  const res = await run("http://www.fjallgear.example/forum/winter-boots", r);
  assert.equal(res.kind, "ok");
  assert.equal(res.kind === "ok" && res.response.body.toString(), "hello");
  assert.equal(res.kind === "ok" && res.address, "198.51.100.80");
  assert.deepEqual(r.requests.map((q) => [q.url, q.address]), [["http://www.fjallgear.example/forum/winter-boots", "198.51.100.80"]]);
  assert.equal(r.requests[0]!.opts.maxBytes, 65536);
  assert.ok(r.requests[0]!.opts.timeoutMs <= 3000);
  assert.match(res.trace.map((t) => `${t.kind}:${t.detail}`).join("\n"), /^note:fixed: www\.fjallgear\.example → 198\.51\.100\.80 \(pinned\)\nfetch:fetch worker → 198\.51\.100\.80:80 \(internet\): pinned GET http:\/\/www\.fjallgear\.example\/forum\/winter-boots → 200, 5 bytes$/);
});

test("a host that is not on the list is refused before any lookup or request", async () => {
  for (const url of ["http://admin.nordvik.internal/", "http://169.254.169.254/latest/meta-data/", "http://2130706433/", "http://[::1]/", "http://evil.example/"]) {
    const r = rig(() => page());
    const res = await run(url, r);
    assert.equal(res.kind, "refused", url);
    assert.equal(r.requests.length, 0, url);
  }
});

test("a trailing dot on an allowlisted host is a different name and is refused", async () => {
  const r = rig(() => page());
  assert.equal((await run("http://www.fjallgear.example./", r)).kind, "refused");
  assert.equal(r.requests.length, 0);
});

test("userinfo is refused, even on an allowlisted host, and the user part cannot hide the real host", async () => {
  for (const url of ["http://www.fjallgear.example@admin.nordvik.internal/", "http://user:pw@www.fjallgear.example/", "http://www.fjallgear.example:80@169.254.169.254/"]) {
    const r = rig(() => page());
    const res = await run(url, r);
    assert.equal(res.kind, "refused", url);
    assert.equal(r.requests.length, 0, url);
  }
});

test("only the default port is allowed", async () => {
  for (const url of ["http://www.fjallgear.example:8080/", "http://www.fjallgear.example:443/", "https://www.fjallgear.example:80/", "http://www.fjallgear.example:22/"]) {
    const r = rig(() => page());
    assert.equal((await run(url, r)).kind, "refused", url);
    assert.equal(r.requests.length, 0, url);
  }
  // 80 for http and 443 for https are the defaults: WHATWG URL drops them.
  for (const url of ["http://www.fjallgear.example:80/", "https://www.fjallgear.example:443/"]) {
    assert.equal((await run(url, rig(() => page()))).kind, "ok", url);
  }
});

test("schemes: only http and https; the check is on the parsed scheme, so an upper-case one is the same scheme", async () => {
  assert.equal((await run("HTTP://www.fjallgear.example/", rig(() => page()))).kind, "ok");
  assert.equal((await run("HtTpS://www.fjallgear.example/", rig(() => page()))).kind, "ok");
  for (const url of ["FILE:///etc/passwd", "file:///etc/passwd", "gopher://www.fjallgear.example/", "ftp://www.fjallgear.example/", "dict://www.fjallgear.example:11211/", "data:text/plain,hi", "javascript:alert(1)"]) {
    const r = rig(() => page());
    assert.equal((await run(url, r)).kind, "refused", url);
    assert.equal(r.requests.length, 0, url);
  }
});

test("a name that resolves to a blocked address is refused, and no request is made", async () => {
  for (const address of ["10.69.0.20", "169.254.169.254", "127.0.0.1", "::1", "::ffff:10.69.0.20", "fd00::1"]) {
    const r = rig(() => page(), { "www.fjallgear.example": address });
    const res = await run("http://www.fjallgear.example/", r);
    assert.equal(res.kind, "refused", address);
    assert.equal(r.requests.length, 0, address);
  }
});

test("a redirect to a relative path is resolved against the current URL and checked again", async () => {
  const r = rig((n) => (n === 1 ? redirect("/forum/winter-boots") : page("boots")));
  const res = await run("http://www.fjallgear.example/out?x=1", r);
  assert.equal(res.kind, "ok");
  assert.deepEqual(r.requests.map((q) => q.url), ["http://www.fjallgear.example/out?x=1", "http://www.fjallgear.example/forum/winter-boots"]);
  assert.equal(res.kind === "ok" && res.url.href, "http://www.fjallgear.example/forum/winter-boots");
  // protocol-relative and path-relative forms
  const r2 = rig((n) => (n === 1 ? redirect("//www.ledgerly.example/logo.png", 301) : n === 2 ? redirect("next/page", 307) : page()));
  assert.equal((await run("http://www.fjallgear.example/a/b", r2)).kind, "ok");
  assert.deepEqual(r2.requests.map((q) => q.url), ["http://www.fjallgear.example/a/b", "http://www.ledgerly.example/logo.png", "http://www.ledgerly.example/next/page"]);
});

test("a redirect to a blocked address, a foreign host or a bad scheme is refused at that hop and nothing is requested", async () => {
  for (const location of ["http://169.254.169.254/latest/meta-data/", "http://admin.nordvik.internal/", "http://10.69.0.20/", "http://[::ffff:10.69.0.20]/", "http://2130706433/", "file:///etc/passwd", "FILE:///etc/passwd", "gopher://www.fjallgear.example/_x", "http://www.fjallgear.example@admin.nordvik.internal/", "http://www.fjallgear.example./", "http://www.fjallgear.example:8080/"]) {
    const r = rig((n) => (n === 1 ? redirect(location) : page("SECRET")));
    const res = await run("http://www.fjallgear.example/out", r);
    assert.equal(res.kind, "refused", location);
    assert.equal(r.requests.length, 1, `${location}: only the first hop was requested`);
    assert.match(refusedWhy(res), /hop 2 Location/, location);
  }
});

test("a redirect to an allowlisted host that now resolves to a blocked address is refused", async () => {
  const dns: Record<string, string> = { "www.fjallgear.example": "198.51.100.80", "www.ledgerly.example": "10.69.0.20" };
  const r = rig((n) => (n === 1 ? redirect("http://www.ledgerly.example/") : page()), dns);
  const res = await run("http://www.fjallgear.example/", r);
  assert.equal(res.kind, "refused");
  assert.equal(r.requests.length, 1);
});

test("a Location that cannot be parsed is refused, and a 3xx without one is just the answer", async () => {
  const r = rig(() => redirect("http://[bad/"));
  assert.equal((await run("http://www.fjallgear.example/", r)).kind, "refused");
  const r2 = rig(() => ({ status: 304, headers: {}, body: Buffer.alloc(0) }));
  const res = await run("http://www.fjallgear.example/", r2);
  assert.equal(res.kind === "ok" && res.response.status, 304);
});

test("three redirects are followed; the fourth is refused (one past the cap)", async () => {
  assert.equal(MAX_HOPS, 3);
  const chain = (hops: number) => rig((n) => (n <= hops ? redirect(`/hop${n}`) : page("end")));
  const ok = chain(3);
  assert.equal((await run("http://www.fjallgear.example/", ok)).kind, "ok");
  assert.equal(ok.requests.length, 4);
  const over = chain(4);
  const res = await run("http://www.fjallgear.example/", over);
  assert.equal(res.kind, "refused");
  assert.equal(over.requests.length, 4, "the redirect past the cap is not followed");
  assert.match(refusedWhy(res), /hop 5/);
  const loop = rig(() => redirect("/"));
  assert.equal((await run("http://www.fjallgear.example/", loop)).kind, "refused");
  assert.equal(loop.requests.length, 4);
});

test("a timeout, a connect error and a too-large body are failures, and carry no body", async () => {
  for (const error of ["timeout", "too-large", "connect"] as const) {
    const res = await run("http://www.fjallgear.example/", rig(() => ({ error })));
    assert.equal(res.kind, "failed", error);
    assert.equal(res.kind === "failed" && res.error, error);
  }
});

test("the whole request shares one time budget across hops", async () => {
  const r = rig((n) => (n <= 2 ? redirect(`/h${n}`) : page()));
  await run("http://www.fjallgear.example/", r);
  const seen = r.requests.map((q) => q.opts.timeoutMs);
  assert.equal(seen.length, 3);
  assert.ok(seen.every((t) => t > 0 && t <= 3000), seen.join());
  assert.ok(seen[2]! <= seen[0]!);
});

test("trace lines for a refused hop name the hop and the Location, without a fetched body", async () => {
  const r = rig((n) => (n === 1 ? redirect("http://169.254.169.254/latest/meta-data/") : page("SECRET")));
  const res = await run("http://www.fjallgear.example/", r);
  assert.equal(res.kind, "refused");
  const text = refusedWhy(res);
  assert.match(text, /fixed: hop 2 Location http:\/\/169\.254\.169\.254\/latest\/meta-data\/ → refused/);
  assert.ok(!text.includes("SECRET"));
});

test("the time budget includes the wait for a worker slot", async () => {
  const { slots } = await import("../../targets/fetcher/src/curl.ts");
  const { unsafePinForTests } = await import("../../targets/fetcher/src/guard.ts");
  const busy = Array.from({ length: 4 }, () => slots.run(() => new Promise<void>((resolve) => setTimeout(resolve, 1200))));
  const began = Date.now();
  const res = await safeFetch(new URL("http://www.fjallgear.example/"), { ...POLICY, timeoutMs: 300 }, { resolve: async () => unsafePinForTests("198.51.100.80") });
  const took = Date.now() - began;
  assert.equal(res.kind, "failed");
  assert.equal(res.kind === "failed" && res.error, "timeout");
  assert.ok(took < 800, `ended after ${took} ms, budget 300`);
  await Promise.all(busy);
});

test("allowlist names are compared lower-case, whatever case the policy spells them in", async () => {
  const hosts = ["WWW.Fjallgear.Example"];
  assert.equal((await safeFetch(new URL("http://www.fjallgear.example/"), { hosts, maxBytes: 1000 }, rig(() => page()).deps as never)).kind, "ok");
  assert.equal((await safeFetch(new URL("http://www.ledgerly.example/"), { hosts, maxBytes: 1000 }, rig(() => page()).deps as never)).kind, "refused");
});

// The webhook features POST: the request (method, headers, body) is part of the policy, and a redirect
// is followed by the HTTP rules (301/302/303 become a GET without the body, 307/308 repeat the POST),
// every hop through the same checks.
const POST_POLICY: SafeFetchPolicy = { hosts: ["hooks.ledgerly.example"], maxBytes: 16384, request: { method: "POST", headers: { "content-type": "application/json" }, body: '{"event":"test"}' } };
const POST_ANSWERS = { "hooks.ledgerly.example": "198.51.100.80" };

test("a policy with a POST request sends the method, headers and body to the pinned address", async () => {
  const r = rig(() => page("{}"), POST_ANSWERS);
  const res = await run("http://hooks.ledgerly.example/nordvik", r, POST_POLICY);
  assert.equal(res.kind, "ok");
  const { opts } = r.requests[0]!;
  assert.equal(opts.method, "POST");
  assert.equal(opts.body, '{"event":"test"}');
  assert.equal(opts.headers?.["content-type"], "application/json");
  assert.equal(opts.headers?.["user-agent"], "nordvik-fetch-worker", "the worker's own headers stay");
});

test("without a request in the policy a fetch is still a plain GET without a body", async () => {
  const r = rig(() => page());
  await run("http://www.fjallgear.example/", r);
  assert.equal(r.requests[0]!.opts.method ?? "GET", "GET");
  assert.equal(r.requests[0]!.opts.body, undefined);
});

test("a POST refused by the allowlist sends nothing", async () => {
  const r = rig(() => page(), POST_ANSWERS);
  for (const u of ["http://169.254.169.254/", "http://hooks.ledgerly.example:8080/", "http://hooks.ledgerly.example@10.69.0.20/", "http://10.69.0.20:80/"]) {
    assert.equal((await run(u, r, POST_POLICY)).kind, "refused", u);
  }
  assert.equal(r.requests.length, 0);
});

test("a 302 after a POST is followed as a GET without the body, a 307 repeats the POST, and every hop is checked", async () => {
  const a = rig((n) => (n === 1 ? redirect("http://hooks.ledgerly.example/done", 302) : page()), POST_ANSWERS);
  assert.equal((await run("http://hooks.ledgerly.example/nordvik", a, POST_POLICY)).kind, "ok");
  assert.deepEqual(a.requests.map((q) => q.opts.method ?? "GET"), ["POST", "GET"]);
  assert.equal(a.requests[1]!.opts.body, undefined);
  assert.equal(a.requests[1]!.opts.headers?.["content-type"], undefined);
  const b = rig((n) => (n === 1 ? redirect("http://hooks.ledgerly.example/again", 307) : page()), POST_ANSWERS);
  assert.equal((await run("http://hooks.ledgerly.example/nordvik", b, POST_POLICY)).kind, "ok");
  assert.deepEqual(b.requests.map((q) => [q.opts.method, q.opts.body]), [["POST", '{"event":"test"}'], ["POST", '{"event":"test"}']]);
  const c = rig((n) => (n === 1 ? redirect("http://10.69.0.20/", 307) : page()), POST_ANSWERS);
  assert.equal((await run("http://hooks.ledgerly.example/nordvik", c, POST_POLICY)).kind, "refused");
  assert.equal(c.requests.length, 1, "the second hop sent nothing");
});

test("a 307 to another allowlisted host carries no body and no caller header, and the trace names the method", async () => {
  const policy: SafeFetchPolicy = { hosts: ["hooks.ledgerly.example", "www.ledgerly.example"], maxBytes: 1000, request: { method: "POST", headers: { authorization: "Bearer K", "content-type": "application/json" }, body: "{}" } }; // secret-scan:allow
  const r = rig((n) => (n === 1 ? redirect("http://www.ledgerly.example/x", 307) : page()), { "hooks.ledgerly.example": "198.51.100.80", "www.ledgerly.example": "198.51.100.80" });
  const res = await run("http://hooks.ledgerly.example/nordvik", r, policy);
  assert.equal(res.kind, "ok");
  assert.deepEqual(r.requests.map((q) => q.opts.method ?? "GET"), ["POST", "GET"]);
  assert.equal(r.requests[1]!.opts.body, undefined);
  assert.equal(r.requests[1]!.opts.headers?.["authorization"], undefined);
  assert.equal(r.requests[1]!.opts.headers?.["content-type"], undefined);
  assert.match(res.trace.map((t) => t.detail).join("\n"), /\(internet\): pinned POST http:\/\/hooks\.ledgerly\.example\/nordvik/);
});

test("an Authorization header goes to the allowlisted host and is dropped on a redirect to any other host, allowlisted or not", async () => {
  const auth = { authorization: "Bearer DEMO-KEY" }; // secret-scan:allow
  const policy: SafeFetchPolicy = { ...POLICY, request: { method: "GET", headers: auth } };
  const sent = (r: ReturnType<typeof rig>) => r.requests.map((q) => q.opts.headers?.["authorization"]);
  // to another allowlisted host
  const r1 = rig((n) => (n === 1 ? redirect("http://www.ledgerly.example/x") : page()));
  assert.equal((await run("http://www.fjallgear.example/start", r1, policy)).kind, "ok");
  assert.deepEqual(sent(r1), ["Bearer DEMO-KEY", undefined]);
  // to a host that is not allowed: refused, nothing is sent
  const r2 = rig((n) => (n === 1 ? redirect("http://evil.example/x") : page()));
  assert.equal((await run("http://www.fjallgear.example/start", r2, policy)).kind, "refused");
  assert.equal(r2.requests.length, 1);
  // once dropped it is not sent again, not even when a later hop returns to the first host
  const r3 = rig((n) => (n === 1 ? redirect("http://www.ledgerly.example/x") : n === 2 ? redirect("http://www.fjallgear.example/back") : page()));
  assert.equal((await run("http://www.fjallgear.example/start", r3, policy)).kind, "ok");
  assert.deepEqual(sent(r3), ["Bearer DEMO-KEY", undefined, undefined]);
  // the same host keeps it over a redirect that changes only the path
  const r4 = rig((n) => (n === 1 ? redirect("/other") : page()));
  assert.equal((await run("http://www.fjallgear.example/start", r4, policy)).kind, "ok");
  assert.deepEqual(sent(r4), ["Bearer DEMO-KEY", "Bearer DEMO-KEY"]);
  // Cookie and Proxy-Authorization are credentials too, whatever their case
  const r5 = rig((n) => (n === 1 ? redirect("http://www.ledgerly.example/x") : page()));
  await run("http://www.fjallgear.example/start", r5, { ...POLICY, request: { method: "GET", headers: { cookie: "a=b", "Proxy-Authorization": "x", Authorization: "y", accept: "*/*" } } });
  assert.deepEqual(Object.keys(r5.requests[1]!.opts.headers ?? {}).sort(), ["accept", "user-agent"]);
});

test("a refusal says which request it was: 1 for the first URL, 2 and up for a redirect's Location", async () => {
  const first = await run("http://169.254.169.254/", rig(() => page()));
  assert.equal(first.kind === "refused" && first.hop, 1);
  const second = await run("http://www.fjallgear.example/out", rig((n) => (n === 1 ? redirect("http://169.254.169.254/") : page())));
  assert.equal(second.kind === "refused" && second.hop, 2);
  // A name that is allowed but resolves to a blocked address is refused at the hop that named it.
  const dns: Record<string, string> = { "www.fjallgear.example": "198.51.100.80", "www.ledgerly.example": "10.69.0.20" };
  const viaDns = await run("http://www.fjallgear.example/", rig((n) => (n === 1 ? redirect("http://www.ledgerly.example/") : page()), dns));
  assert.equal(viaDns.kind === "refused" && viaDns.hop, 2);
  const over = await run("http://www.fjallgear.example/", rig((n) => (n <= 4 ? redirect(`/hop${n}`) : page())));
  assert.equal(over.kind === "refused" && over.hop, 5);
  assert.equal(over.kind === "refused" && over.cause, "too-many-redirects");
  const bad = await run("http://www.fjallgear.example/", rig(() => redirect("http://[bad/")));
  assert.equal(bad.kind === "refused" && bad.hop, 2);
  assert.equal(bad.kind === "refused" && bad.cause, "bad-location");
});

test("a fetch abandoned while queued for a slot never connects afterwards", async () => {
  const { createServer } = await import("node:http");
  const { slots } = await import("../../targets/fetcher/src/curl.ts");
  const { getPinned, unsafePinForTests } = await import("../../targets/fetcher/src/guard.ts");
  let hits = 0;
  const server = createServer((_req, res) => {
    hits++;
    res.end("hi");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const busy = Array.from({ length: 4 }, () => slots.run(() => new Promise<void>((resolve) => setTimeout(resolve, 600))));
  try {
    const res = await safeFetch(new URL("http://www.fjallgear.example/"), { ...POLICY, timeoutMs: 200 }, {
      resolve: async () => unsafePinForTests("127.0.0.1"),
      get: (_url, pin, opts) => getPinned(new URL(`http://127.0.0.1:${port}/`), pin, opts),
    });
    assert.equal(res.kind === "failed" && res.error, "timeout");
    assert.equal(slots.queued, 0, "the abandoned request left the queue");
    await Promise.all(busy);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(hits, 0, "no connection after the slot was freed");
  } finally {
    server.close();
  }
});
