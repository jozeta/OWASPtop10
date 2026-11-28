import { test, after } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, cookiePair, getPage, postForm, shopSql } from "./helpers.ts";

const base = `${ORIGINS.shop}/v/sqli-auth-bypass/vulnerable`;

after(async () => {
  await shopSql("DELETE FROM users WHERE username LIKE 'zz.extra%'");
});

test("the seed has four categories and every product belongs to one", async () => {
  assert.equal((await shopSql("SELECT COUNT(*) FROM categories")).trim(), "4");
  assert.equal((await shopSql("SELECT COUNT(*) FROM products WHERE category_id IS NULL")).trim(), "0");
});

test("the Customers page lists the first 8 and says how many there are", async () => {
  await shopSql(
    "INSERT INTO users (username,email,password_hash,role) VALUES ('zz.extra1','x1@x.example',MD5('x'),'customer'),('zz.extra2','x2@x.example',MD5('x'),'customer')",
  );
  const r = await postForm(`${base}/login`, { customer: "admin' -- -", secret: "x" });
  const page = await getPage(`${base}/admin/customers`, cookiePair(r));
  assert.equal(page.status, 200);
  assert.match(page.text, /Showing 8 of 10 customers/);
  assert.doesNotMatch(page.text, /zz\.extra1/);
});

test("the XSS seeds: six reviews, three support messages, ids from 1001 up", async () => {
  assert.equal((await shopSql("SELECT COUNT(*) FROM reviews WHERE id < 1001")).trim(), "6");
  assert.equal((await shopSql("SELECT COUNT(*) FROM support_messages WHERE id < 1001")).trim(), "3");
  assert.ok(Number((await shopSql("SELECT AUTO_INCREMENT FROM information_schema.tables WHERE table_schema = database() AND table_name = 'reviews'")).trim()) >= 1001);
  assert.match(await shopSql("SELECT nickname FROM reviews WHERE product_id = 2 ORDER BY id"), /Sofia N\.\nLars/);
});
