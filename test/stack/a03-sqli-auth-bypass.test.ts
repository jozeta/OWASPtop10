import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ORIGINS, postForm, readTrace } from "./helpers.ts";

const login = (mode: string) => `${ORIGINS.shop}/v/sqli-auth-bypass/${mode}/login`;

test("the shop home page renders and may only be framed by the presenter", async () => {
  const res = await fetch(`${ORIGINS.shop}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Nordvik/);
  assert.match(res.headers.get("content-security-policy") ?? "", /frame-ancestors http:\/\/127\.0\.0\.1:\d+/);
});

test("vulnerable: a comment in the username bypasses the password check", async () => {
  const r = await postForm(login("vulnerable"), { username: "admin' -- -", password: "x" });
  assert.match(r.text, /Signed in as admin \(admin\)/);
});

test("vulnerable: a login attempt emits a sql trace event with the exact query", async () => {
  // A unique marker proves the event is from this attempt, not from the stream's history of earlier runs.
  const marker = `x-${randomUUID()}`;
  await postForm(login("vulnerable"), { username: "admin' -- -", password: marker });
  const event = await readTrace("sqli-auth-bypass", (e) => e["kind"] === "sql" && String(e["detail"]).includes(marker));
  assert.ok(String(event["detail"]).includes("admin' -- -"), JSON.stringify(event));
});

test("naive: the blocklist stops '-- ' but not '#'", async () => {
  const blocked = await postForm(login("naive"), { username: "admin' -- -", password: "x" });
  assert.match(blocked.text, /forbidden characters/);
  const bypass = await postForm(login("naive"), { username: "admin' #", password: "x" });
  assert.match(bypass.text, /Signed in as admin \(admin\)/);
});

test("fixed: injection fails but the real password works", async () => {
  for (const username of ["admin' -- -", "admin' #"]) {
    const r = await postForm(login("fixed"), { username, password: "x" });
    assert.match(r.text, /Invalid username or password\./);
  }
  const ok = await postForm(login("fixed"), { username: "erik.lund", password: "lingonberry-2021" });
  assert.match(ok.text, /Signed in as erik\.lund \(customer\)/);
});

test("the login form is served, and an unknown mode is a 404", async () => {
  const form = await fetch(login("vulnerable"));
  assert.equal(form.status, 200);
  assert.match(await form.text(), /<form/);
  const missing = await fetch(`${ORIGINS.shop}/v/sqli-auth-bypass/admin/login`);
  assert.equal(missing.status, 404);
});
