import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ORIGINS, compose, inAttacker } from "./helpers.ts";

const run = promisify(execFile);

// The gateway's guards on the presenter (8080) and terminal (8090) ports, proved against the
// running stack from the host: the Host check (R8, DNS rebinding), the WebSocket Origin check (R8),
// Sec-Fetch-Site and the terminal's frame-ancestors (F5).

const presenter = new URL(ORIGINS.presenter);
const terminal = new URL(ORIGINS.terminal);

interface Answer { status: number; headers: Record<string, string | string[] | undefined> }

/** A raw request, so the Host header can be anything (fetch always sends the URL's host). */
function raw(url: URL, headers: Record<string, string>, path = "/", method = "GET"): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, path, method, headers, timeout: 10_000 }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, headers: res.headers });
    });
    // A successful WebSocket upgrade: report it as 101 and drop the socket.
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0, headers: res.headers });
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end();
  });
}

test("a still's POST over nginx's 1 MiB default reaches the presenter through 8080 (its own limit decides)", async () => {
  // 1.2 MiB of JSON: under the presenter's 1536 KiB, over nginx's default. The presenter answers (a 400 for a still it
  // doesn't know), never the gateway's 413.
  const body = JSON.stringify({ page: "x", variant: "path-traversal", step: 0, html: "a".repeat(1_250_000) });
  const res = await fetch(`${ORIGINS.presenter}/api/snapshot`, { method: "POST", headers: { origin: ORIGINS.presenter, "content-type": "application/json" }, body, signal: AbortSignal.timeout(10_000) });
  const text = await res.text();
  assert.notEqual(res.status, 413, text.slice(0, 200));
  assert.doesNotMatch(text, /nginx|Request Entity Too Large/i);
  // Over 2 MiB the gateway refuses it.
  const big = await fetch(`${ORIGINS.presenter}/api/snapshot`, { method: "POST", headers: { origin: ORIGINS.presenter, "content-type": "application/json" }, body: "x".repeat(2_200_000), signal: AbortSignal.timeout(10_000) });
  assert.equal(big.status, 413);
  await big.body?.cancel();
});

const upgrade = (origin: string) =>
  raw(terminal, {
    host: terminal.host,
    origin,
    connection: "Upgrade",
    upgrade: "websocket",
    "sec-websocket-version": "13",
    "sec-websocket-key": randomBytes(16).toString("base64"),
    "sec-websocket-protocol": "tty",
  });

test("the terminal accepts a WebSocket from its own origin and refuses any other Origin", async () => {
  assert.equal((await upgrade(ORIGINS.terminal)).status, 101, "control: the terminal's own origin upgrades");
  assert.equal((await upgrade("http://evil.example")).status, 403);
  assert.equal((await upgrade(ORIGINS.presenter)).status, 403, "not even the presenter's origin");
});

test("the presenter and terminal ports refuse any Host but 127.0.0.1:<port>", async () => {
  for (const url of [presenter, terminal]) {
    assert.equal((await raw(url, { host: url.host })).status, 200, `${url.host} itself`);
    assert.equal((await raw(url, { host: `localhost:${url.port}` })).status, 403, `localhost:${url.port}`);
    assert.equal((await raw(url, { host: `evil.example:${url.port}` })).status, 403, `evil.example:${url.port}`);
  }
});

test("the presenter and terminal ports refuse cross-site requests (Sec-Fetch-Site)", async () => {
  for (const url of [presenter, terminal]) {
    assert.equal((await raw(url, { host: url.host, "sec-fetch-site": "cross-site" })).status, 403, `${url.host} cross-site`);
    for (const site of ["same-origin", "same-site", "none"]) {
      assert.equal((await raw(url, { host: url.host, "sec-fetch-site": site })).status, 200, `${url.host} ${site}`);
    }
  }
});

test("only the presenter may frame the terminal", async () => {
  const ok = await raw(terminal, { host: terminal.host });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-security-policy"], `frame-ancestors ${ORIGINS.presenter}`);
  // Also on refusals, so no error page can be framed either.
  const refused = await raw(terminal, { host: terminal.host, "sec-fetch-site": "cross-site" });
  assert.equal(refused.headers["content-security-policy"], `frame-ancestors ${ORIGINS.presenter}`);
});

// CR2: the target ports have the same Host allowlist and cross-site refusal, so a DNS-rebinding
// page or another site can't drive the vulnerable targets. The presenter frames them same-site.
const targets = [ORIGINS.shop, ORIGINS.portal, ORIGINS.intranet].map((o) => new URL(o));

test("the target ports refuse any Host but 127.0.0.1:<port>, and cross-site requests", async () => {
  for (const url of targets) {
    const own = (await raw(url, { host: url.host })).status;
    assert.ok(own > 0 && own !== 403, `${url.host} itself answers (${own})`);
    assert.equal((await raw(url, { host: `localhost:${url.port}` })).status, 403, `localhost:${url.port}`);
    assert.equal((await raw(url, { host: `rebind.example:${url.port}` })).status, 403, `rebind.example:${url.port}`);
    assert.equal((await raw(url, { host: url.host, "sec-fetch-site": "cross-site" })).status, 403, `${url.host} cross-site`);
    const nav = { host: url.host, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
    assert.equal((await raw(url, nav)).status, 403, `${url.host} cross-site link`);
    for (const site of ["same-origin", "same-site", "none"]) {
      assert.notEqual((await raw(url, { host: url.host, "sec-fetch-site": site })).status, 403, `${url.host} ${site}`);
    }
  }
});

// CR8: on 8080 only, a link from another site (a top-level navigation to a document) opens the
// presenter; everything else cross-site is still refused, and 8090 refuses even links.
test("the presenter port lets a cross-site link through, and nothing else cross-site", async () => {
  const xs = (mode: string, dest: string) => ({ host: presenter.host, "sec-fetch-site": "cross-site", "sec-fetch-mode": mode, "sec-fetch-dest": dest });
  assert.equal((await raw(presenter, xs("navigate", "document"))).status, 200, "a link from another site");
  assert.equal((await raw(presenter, xs("navigate", "iframe"))).status, 403, "framed by another site");
  assert.equal((await raw(presenter, xs("no-cors", "script"))).status, 403, "a script include");
  assert.equal((await raw(presenter, xs("cors", "empty"))).status, 403, "a fetch");
  assert.equal((await raw(presenter, { host: presenter.host, "sec-fetch-site": "cross-site" })).status, 403, "no mode or dest");
  const t = { host: terminal.host, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
  assert.equal((await raw(terminal, t)).status, 403, "8090 refuses a cross-site link too");
});

// D1: Fjordpost Mail on its own loopback port, for the presenter's browser only (the Victim pane's
// mailbox). The same guards as the targets, plus the presenter-only framing of the terminal, and no
// nordvik or control source: the attacker box reads the mail directly, never through the gateway.
const mail = new URL(ORIGINS.mail);
const FRAME_ANCESTORS = `frame-ancestors ${ORIGINS.presenter}`;

/** Every frame-ancestors directive of an answer's CSP headers (the gateway's and the app's own). */
function frameAncestors(a: Answer): string[] {
  const h = a.headers["content-security-policy"];
  const all = (Array.isArray(h) ? h : [h ?? ""]).join(", ");
  return [...all.matchAll(/frame-ancestors [^;,]+/g)].map((m) => m[0].trim());
}

test("the mail port answers the sign-in page for its own Host, and refuses another Host and cross-site requests", async () => {
  const own = await raw(mail, { host: mail.host }, "/login");
  assert.equal(own.status, 200, "the sign-in page");
  for (const host of [`localhost:${mail.port}`, `rebind.example:${mail.port}`]) assert.equal((await raw(mail, { host }, "/login")).status, 403, host);
  assert.equal((await raw(mail, { host: mail.host, "sec-fetch-site": "cross-site" }, "/login")).status, 403, "cross-site");
  const nav = { host: mail.host, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
  assert.equal((await raw(mail, nav, "/login")).status, 403, "a cross-site link");
  for (const site of ["same-origin", "same-site", "none"]) assert.equal((await raw(mail, { host: mail.host, "sec-fetch-site": site }, "/login")).status, 200, site);
});

test("only the presenter may frame the mail, on a 200, a 403 and a 404", async () => {
  const ok = await raw(mail, { host: mail.host }, "/login");
  const refused = await raw(mail, { host: mail.host, "sec-fetch-site": "cross-site" }, "/login");
  const missing = await raw(mail, { host: mail.host }, "/no-such-page");
  for (const [what, a, status] of [["200", ok, 200], ["403", refused, 403], ["404", missing, 404]] as const) {
    assert.equal(a.status, status, what);
    const fa = frameAncestors(a);
    assert.ok(fa.length > 0, `${what}: a frame-ancestors`);
    for (const d of fa) assert.equal(d, FRAME_ANCESTORS, `${what}: ${d}`);
  }
});

test("the mail port refuses a nordvik source: the attacker box through the gateway's nordvik address", async () => {
  const net = `${process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10"}_nordvik`;
  const [id] = (await compose("ps", "-q", "gateway")).stdout.trim().split("\n").filter(Boolean);
  const [g] = JSON.parse((await run("docker", ["inspect", id!])).stdout) as { NetworkSettings: { Networks: Record<string, { IPAddress: string }> } }[];
  const nordvik = [g!.NetworkSettings.Networks[net]?.IPAddress ?? ""];
  assert.match(nordvik[0]!, /^10\.68\.0\.\d+$/, "the gateway's nordvik address");
  const r = await inAttacker([`curl -s -m 5 -o /dev/null -w '%{http_code}' -H 'Host: ${mail.host}' http://${nordvik[0]}:8092/login`]);
  assert.equal(r.stdout.trim(), "403", r.stdout + r.stderr);
  // Control: the same request reaches the mail catcher directly (the attacker box's way in).
  const direct = await inAttacker([`curl -s -m 5 -o /dev/null -w '%{http_code}' http://10.68.0.15:8025/login`]);
  assert.equal(direct.stdout.trim(), "200", direct.stdout + direct.stderr);
});

test("the mail port can't post mail: POST /api/messages through 8092 is 403", async () => {
  const body = JSON.stringify({ from: "no-reply@nordvik.example", to: "anna.berg@nordvik.example", subject: "Through the gateway", text: "x" });
  const r = await fetch(`${ORIGINS.mail}/api/messages`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(10_000) });
  assert.equal(r.status, 403);
  await r.arrayBuffer();
});

// D2: the collector's out-of-band callbacks page, /loot/oob/<mode>, is the second exception to 8091's
// frame-ancestors 'none'. The location is anchored, so no normalisation, case, trailing slash or extra
// path turns it into a frame of the Loot page or the log.
const collectorUrl = new URL(ORIGINS.collector);

test("D2: /loot/oob/<mode> frames for the presenter only, and every near miss stays 'none'", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const a = await raw(collectorUrl, { host: collectorUrl.host }, `/loot/oob/${mode}`);
    assert.equal(a.status, 200, mode);
    assert.deepEqual(frameAncestors(a), [FRAME_ANCESTORS], mode);
  }
  for (const path of [
    "/loot/",
    "/loot/oob/",
    "/loot/oob/other",
    "/loot/oob/vulnerable/",
    "/loot/oob/vulnerable/x",
    "/LOOT/oob/vulnerable",
    "/loot/oob/%2e%2e/log.txt",
    "/loot/oob/vulnerable/../../log.txt",
    "/",
    "/log.txt",
  ]) {
    const a = await raw(collectorUrl, { host: collectorUrl.host }, path);
    assert.deepEqual(frameAncestors(a), ["frame-ancestors 'none'"], `${path} (${a.status})`);
  }
  // A refused request for the callbacks page is still refused (the Host and Sec-Fetch-Site checks apply).
  assert.equal((await raw(collectorUrl, { host: collectorUrl.host, "sec-fetch-site": "cross-site" }, "/loot/oob/vulnerable")).status, 403);
  assert.equal((await raw(collectorUrl, { host: `localhost:${collectorUrl.port}` }, "/loot/oob/vulnerable")).status, 403);
});

test("D2: the collector's public listener (the stand-in internet) answers 404 on /loot/oob/<mode>", async () => {
  const r = await inAttacker(["for m in vulnerable naive fixed; do curl -s -m 5 -o /dev/null -w '%{http_code} ' http://198.51.100.20:8000/loot/oob/$m; done"]);
  assert.equal(r.stdout.trim(), "404 404 404", r.stdout + r.stderr);
  // Control: the same listener answers an /oob/ callback.
  const oob = await inAttacker(["curl -s -m 5 -o /dev/null -w '%{http_code}' http://198.51.100.20:8000/oob/gateway-test-control"]);
  assert.equal(oob.stdout.trim(), "200", oob.stdout + oob.stderr);
});
