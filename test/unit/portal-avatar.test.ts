import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import type pg from "pg";
import { CONVERTER_BOUNDS, CONVERT_TIMEOUT_MS, MESSAGES, avatarRouter } from "../../targets/portal/src/variants/imagemagick-file-read/avatar.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

const db = {
  query: async (sql: string) => {
    if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) return { rows: [{ id: 3, username: "anna.berg", role: "customer", email: "anna.berg@nordvik.example" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  },
} as unknown as pg.Pool;

/** A stand-in image service: `handler` answers every request. */
async function fakeConverter(handler: http.RequestListener) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => {
      server.closeAllConnections();
      server.close();
    } };
}

async function servePortal(converterUrl: string, convertMs?: number) {
  process.env["CONVERTER_URL"] = converterUrl;
  const deps: PortalDeps = { db, trace: () => {}, variant: "imagemagick-file-read", mode: "fixed" };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use("/v/imagemagick-file-read/fixed", avatarRouter(deps, convertMs === undefined ? {} : { convertMs }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/imagemagick-file-read/fixed`;
  const login = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "customer=anna.berg&secret=x" });
  const cookie = login.headers.getSetCookie()[0]!.split(";")[0]!;
  const upload = async () => {
    const res = await fetch(`${url}/api/avatar`, { method: "PUT", headers: { cookie, "content-type": "image/png" }, body: PNG });
    return { status: res.status, body: await res.text() };
  };
  return { upload, close: () => server.close() };
}

test("the portal's convert timeout is above the image service's worst case, from the service's own bounds", () => {
  const convert = readFileSync(new URL("../../targets/converter/src/convert.ts", import.meta.url), "utf8");
  assert.match(convert, new RegExp(`createJobs\\(${CONVERTER_BOUNDS.slots}, ${CONVERTER_BOUNDS.queue}\\)`), "the slots and queue match the converter's");
  assert.match(convert, new RegExp(`const TIMEOUT_MS = ${CONVERTER_BOUNDS.runMs.toLocaleString("en").replace(",", "_")};`), "one run's bound matches");
  const { slots, queue, runMs } = CONVERTER_BOUNDS;
  // The last queued job waits for every job ahead of it (the running ones and the queue) and then runs itself.
  const worst = Math.ceil((slots + queue) / slots) * runMs + runMs;
  assert.ok(CONVERT_TIMEOUT_MS > worst, `${CONVERT_TIMEOUT_MS} > ${worst}`);
  assert.ok(CONVERT_TIMEOUT_MS <= 40_000, "still bounded");
});

test("a refused connection says the image service is not running", async () => {
  const gone = await fakeConverter(() => {});
  const url = gone.url;
  gone.close();
  const p = await servePortal(url);
  try {
    assert.deepEqual(await p.upload(), { status: 503, body: `${MESSAGES.notRunning}\n` });
  } finally {
    p.close();
  }
});

test("a converter that does not answer in time says busy, not 'not running'", async () => {
  const slow = await fakeConverter(() => {});
  const p = await servePortal(slow.url, 200);
  try {
    assert.deepEqual(await p.upload(), { status: 503, body: `${MESSAGES.busy}\n` });
  } finally {
    p.close();
    slow.close();
  }
});

test("a timeout in the middle of the thumbnail's body says busy, not the generic failure", async () => {
  const stalls = await fakeConverter((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "image/png", "content-length": "1000" });
      res.write(PNG);
    });
  });
  const p = await servePortal(stalls.url, 300);
  try {
    assert.deepEqual(await p.upload(), { status: 503, body: `${MESSAGES.busy}\n` });
  } finally {
    p.close();
    stalls.close();
  }
});

test("the converter's own 503 busy is answered as busy", async () => {
  const busy = await fakeConverter((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(503, { "content-type": "text/plain" });
      res.end("The image service is busy. Try again in a moment.\n");
    });
  });
  const p = await servePortal(busy.url);
  try {
    assert.deepEqual(await p.upload(), { status: 503, body: `${MESSAGES.busy}\n` });
  } finally {
    p.close();
    busy.close();
  }
});
