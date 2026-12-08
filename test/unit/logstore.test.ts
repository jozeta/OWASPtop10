// A09 logs-deleted-after-rce (R12, P-F10): the off-box log store. Only its clients may write or read, only the lesson's
// three scopes exist, nothing can be deleted or overwritten, a line is at most 2048 bytes and a scope keeps its last
// 500; a shipped line whose count is not above the last one means the intranet's local log lost lines, and the store
// keeps an alert for it. Its reset is on the loopback listener only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { LINE_MAX, LOST_TITLE, MAX_LINES, READ_LINES, createLogstore } from "../../targets/services/src/logstore/store.ts";

const SCOPE = "logs-deleted-after-rce/fixed";

/** The store's router on an ephemeral loopback port; `clients` are the addresses it serves (the test connects from 127.0.0.1). */
async function serve(clients: string[], now?: () => Date) {
  const store = createLogstore({ clients: new Set(clients), now });
  const app = express();
  app.use(store.router);
  app.use((_req, res) => {
    res.status(404).type("text").send("Not found");
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    store,
    base,
    post: (scope: string, body: unknown) => fetch(`${base}/lines/${scope}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    read: async (scope = SCOPE) => (await (await fetch(`${base}/lines/${scope}`)).json()) as { lines: string[]; last: number; alerts: { time: string; title: string; detail: string }[] },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("only a listed client may write or read: anyone else gets 403 and stores nothing", async () => {
  const s = await serve(["10.72.0.13"]);
  try {
    const post = await s.post(SCOPE, { line: "x", seq: 1 });
    assert.equal(post.status, 403);
    assert.equal((await fetch(`${s.base}/lines/${SCOPE}`)).status, 403);
    assert.equal((await fetch(`${s.base}/lines/${SCOPE}`, { method: "DELETE" })).status, 403);
  } finally {
    await s.close();
  }
});

test("only the lesson's three scopes exist: anything else is 404", async () => {
  const s = await serve(["127.0.0.1"]);
  try {
    for (const scope of ["log-injection/fixed", "logs-deleted-after-rce/other", "logs-deleted-after-rce", "logs-deleted-after-rce/fixed/x", "LOGS-DELETED-AFTER-RCE/fixed"]) {
      assert.equal((await s.post(scope, { line: "x", seq: 1 })).status, 404, `POST ${scope}`);
      assert.equal((await fetch(`${s.base}/lines/${scope}`)).status, 404, `GET ${scope}`);
    }
    for (const mode of ["vulnerable", "naive", "fixed"]) assert.equal((await s.post(`logs-deleted-after-rce/${mode}`, { line: "x", seq: 1 })).status, 201, mode);
  } finally {
    await s.close();
  }
});

test("no delete, no overwrite: DELETE, PUT and PATCH are 405 and the lines stay", async () => {
  const s = await serve(["127.0.0.1"]);
  try {
    assert.equal((await s.post(SCOPE, { line: "first", seq: 1 })).status, 201);
    for (const method of ["DELETE", "PUT", "PATCH"]) {
      const r = await fetch(`${s.base}/lines/${SCOPE}`, { method, headers: { "content-type": "application/json" }, body: method === "DELETE" ? undefined : JSON.stringify({ line: "other", seq: 1 }) });
      assert.equal(r.status, 405, method);
      assert.equal(r.headers.get("allow"), "GET, POST");
    }
    assert.deepEqual((await s.read()).lines, ["first"]);
  } finally {
    await s.close();
  }
});

test("a line of 2048 bytes is stored, one of 2049 is refused (413); a malformed body or a control character is 400", async () => {
  const s = await serve(["127.0.0.1"]);
  try {
    assert.equal(LINE_MAX, 2048);
    assert.equal((await s.post(SCOPE, { line: "é".repeat(1024), seq: 1 })).status, 201, "2048 bytes");
    assert.equal((await s.post(SCOPE, { line: "a" + "é".repeat(1024), seq: 2 })).status, 413, "2049 bytes");
    for (const body of [{ line: "", seq: 3 }, { line: 5, seq: 3 }, { line: "x" }, { line: "x", seq: 0 }, { line: "x", seq: 1.5 }, { line: "x", seq: "3" }, { line: "a\nb", seq: 3 }, { line: "a\rb", seq: 3 }, { line: "a\u2028b", seq: 3 }, [], null]) {
      assert.equal((await s.post(SCOPE, body)).status, 400, JSON.stringify(body));
    }
    const text = await fetch(`${s.base}/lines/${SCOPE}`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
    assert.equal(text.status, 400, "not JSON");
    assert.equal((await s.read()).lines.length, 1);
  } finally {
    await s.close();
  }
});

test("a scope keeps its last 500 lines; a read gives the last 200, oldest first, and the last count", async () => {
  const s = await serve(["127.0.0.1"]);
  try {
    assert.equal(MAX_LINES, 500);
    assert.equal(READ_LINES, 200);
    for (let i = 1; i <= MAX_LINES + 1; i++) assert.equal((await s.post(SCOPE, { line: `line ${i}`, seq: Math.min(i, 500) })).status, 201);
    assert.equal(s.store.size(SCOPE), 500);
    const view = await s.read();
    assert.equal(view.lines.length, 200);
    assert.equal(view.lines[0], "line 302");
    assert.equal(view.lines.at(-1), "line 501");
    assert.equal(view.last, 500);
    // A full local file (500 lines) can't grow, so an equal count there is not a loss.
    assert.deepEqual(view.alerts, []);
  } finally {
    await s.close();
  }
});

test("a count not above the last one stores 'The local log lost lines' once per shipped line, and the scopes stay apart", async () => {
  const s = await serve(["127.0.0.1"], () => new Date("2026-12-08T09:15:30Z"));
  try {
    for (const seq of [1, 2, 3]) await s.post(SCOPE, { line: `line ${seq}`, seq });
    assert.deepEqual((await s.read()).alerts, []);
    // The local file was deleted: its next line is line 1 again.
    await s.post(SCOPE, { line: "after", seq: 1 });
    let view = await s.read();
    assert.deepEqual(view.alerts, [{ time: "09:15:30", title: LOST_TITLE, detail: "intranet: 1 lines on the server, 3 shipped" }]);
    assert.equal(view.last, 1);
    assert.deepEqual(view.lines, ["line 1", "line 2", "line 3", "after"]);
    // Counting on from there is no loss.
    await s.post(SCOPE, { line: "next", seq: 2 });
    assert.equal((await s.read()).alerts.length, 1);
    // An equal count below the local cap: a line went missing too.
    await s.post(SCOPE, { line: "same", seq: 2 });
    view = await s.read();
    assert.equal(view.alerts.length, 2);
    assert.equal(view.alerts[1]!.detail, "intranet: 2 lines on the server, 2 shipped");
    // Another scope saw none of it.
    assert.deepEqual(await s.read("logs-deleted-after-rce/naive"), { lines: [], last: 0, alerts: [] });
  } finally {
    await s.close();
  }
});

test("alerts are capped at the last 50", async () => {
  const s = await serve(["127.0.0.1"]);
  try {
    await s.post(SCOPE, { line: "start", seq: 10 });
    for (let i = 0; i < 60; i++) await s.post(SCOPE, { line: `drop ${i}`, seq: 1 });
    assert.equal((await s.read()).alerts.length, 50);
  } finally {
    await s.close();
  }
});

test("reset empties every scope; the network app has no reset route, the entry puts it on the loopback listener only", async () => {
  const s = await serve(["127.0.0.1"]);
  try {
    await s.post(SCOPE, { line: "x", seq: 1 });
    assert.equal((await fetch(`${s.base}/__reset`, { method: "POST" })).status, 404, "not on the router");
    s.store.reset();
    assert.deepEqual(await s.read(), { lines: [], last: 0, alerts: [] });
  } finally {
    await s.close();
  }
  const entry = readFileSync(new URL("../../targets/services/src/logstore.ts", import.meta.url), "utf8");
  assert.match(entry, /^status\.post\("\/__reset"/m, "the reset is on the loopback listener (status)");
  assert.doesNotMatch(entry, /app\.(post|all|use)\("\/__reset"/, "and not on the network listener");
  assert.match(entry, /standIn\("logstore"/);
  assert.match(entry, /LOGSTORE_CLIENTS/);
});
