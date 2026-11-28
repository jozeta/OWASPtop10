import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomBytes } from "node:crypto";
import { ORIGINS } from "./helpers.ts";

// The gateway's guards on the presenter (8080) and terminal (8090) ports, proved against the
// running stack from the host: the Host check (R8, DNS rebinding), the WebSocket Origin check (R8),
// Sec-Fetch-Site and the terminal's frame-ancestors (F5).

const presenter = new URL(ORIGINS.presenter);
const terminal = new URL(ORIGINS.terminal);

interface Answer { status: number; headers: Record<string, string | string[] | undefined> }

/** A raw request, so the Host header can be anything (fetch always sends the URL's host). */
function raw(url: URL, headers: Record<string, string>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, path: "/", headers, timeout: 10_000 }, (res) => {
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
