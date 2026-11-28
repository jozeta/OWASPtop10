import { test } from "node:test";
import assert from "node:assert/strict";
import { connect, createServer } from "node:net";
import type { AddressInfo, Server } from "node:net";
import { networkInterfaces } from "node:os";
import { startForwarders } from "../../victim/src/forward.ts";

const listenOn = (server: Server, port: number, host: string) =>
  new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve((server.address() as AddressInfo).port));
  });

/** A port that was free a moment ago. */
async function freePort(): Promise<number> {
  const s = createServer();
  const port = await listenOn(s, 0, "127.0.0.1");
  await new Promise((r) => s.close(r));
  return port;
}

/** Connects, writes `text`, half-closes and returns everything the other side sent. */
const exchange = (host: string, port: number, text: string) =>
  new Promise<string>((resolve, reject) => {
    let got = "";
    const s = connect({ host, port }, () => s.end(text));
    s.setEncoding("utf8");
    s.on("data", (d) => (got += d));
    s.on("end", () => resolve(got));
    s.on("error", reject);
  });

test("a forwarder pipes bytes both ways to its fixed upstream", async () => {
  const echo = createServer((s) => s.pipe(s));
  const upstream = await listenOn(echo, 0, "127.0.0.1");
  const listen = await freePort();
  const stop = await startForwarders([{ listen, to: { host: "127.0.0.1", port: upstream } }]);
  try {
    assert.equal(await exchange("127.0.0.1", listen, "GET /c?probe HTTP/1.1\r\n\r\n"), "GET /c?probe HTTP/1.1\r\n\r\n");
  } finally {
    stop();
    echo.close();
  }
});

test("a forwarder listens on 127.0.0.1 only", async () => {
  const echo = createServer((s) => s.pipe(s));
  const upstream = await listenOn(echo, 0, "127.0.0.1");
  const listen = await freePort();
  const stop = await startForwarders([{ listen, to: { host: "127.0.0.1", port: upstream } }]);
  try {
    // The port is taken on loopback, and free on every other address of this machine.
    const other = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
    if (other) {
      const probe = createServer();
      await listenOn(probe, listen, other);
      await new Promise((r) => probe.close(r));
    }
    await assert.rejects(listenOn(createServer(), listen, "127.0.0.1"), { code: "EADDRINUSE" });
  } finally {
    stop();
    echo.close();
  }
});

test("a connection to a dead upstream is closed, and the forwarder keeps running", async () => {
  const dead = await freePort();
  const echo = createServer((s) => s.pipe(s));
  const live = await listenOn(echo, 0, "127.0.0.1");
  const [a, b] = [await freePort(), await freePort()];
  const stop = await startForwarders([
    { listen: a, to: { host: "127.0.0.1", port: dead } },
    { listen: b, to: { host: "127.0.0.1", port: live } },
  ]);
  try {
    assert.equal(await exchange("127.0.0.1", a, "x").catch(() => ""), "");
    assert.equal(await exchange("127.0.0.1", b, "still here"), "still here");
  } finally {
    stop();
    echo.close();
  }
});
