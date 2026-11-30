import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getPage, getQuery, inAttacker, readTrace, traceCursor } from "./helpers.ts";

const base = (mode: string) => `${ORIGINS.shop}/v/sqli-sqlmap/${mode}`;
const products = (mode: string, category: string) => getQuery(`${base(mode)}/products`, { category });

const decode = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const names = (html: string) => [...html.matchAll(/<article class="card"><h2[^>]*>(.*?)<\/h2>/g)].map((m) => decode(m[1]!));

const SQLMAP_TIMEOUT = 240_000;
const LESSON = "A03/sql-injection/sqlmap.md";

/**
 * Runs one of the lesson's sqlmap lines. The tool gets its own empty output directory (so a stale
 * session cannot fake a pass) and a `timeout` of its own (inAttacker does not kill the child).
 */
async function sqlmap(fence: string, dir: string) {
  assert.ok(fence.startsWith("sqlmap "), fence);
  assert.ok(!fence.includes("\n"), "one line");
  return inAttacker([`rm -rf /tmp/${dir}`, `timeout 200 ${fence} --output-dir=/tmp/${dir} </dev/null 2>&1`], SQLMAP_TIMEOUT);
}

const fenceFor = async (...needles: string[]) => {
  const f = (await demoFences(LESSON)).filter((c) => needles.every((n) => c.includes(n)));
  assert.equal(f.length, 1, `exactly one fence has ${needles.join(" and ")}: ${f.join(" | ")}`);
  return f[0]!;
};

test("vulnerable: the category page lists Textiles", async () => {
  const r = await products("vulnerable", "2");
  assert.equal(r.status, 200);
  assert.deepEqual(names(r.text), ["Knitted mittens, grey", "Linen tea towel, set of two", "Reindeer hide seat pad", "Wool blanket, fjord blue"]);
  assert.match(r.text, /<a href="products\?category=2" aria-current="page">Textiles<\/a>/);
  for (const c of ["Kitchen", "Decor", "Pantry"]) assert.match(r.text, new RegExp(`>${c}</a>`));
  const bare = await getPage(`${base("vulnerable")}/products`);
  assert.equal(bare.status, 303);
  assert.equal(bare.location, "products?category=1");
});

test("vulnerable: a quote breaks the page", async () => {
  const r = await products("vulnerable", "2'");
  assert.equal(r.status, 200);
  assert.match(r.text, /Something went wrong/);
  assert.doesNotMatch(r.text, /syntax|ER_|mysql/i, "no database detail on the page");
});

test("sqlmap finds the parameter and reads the banner", { timeout: SQLMAP_TIMEOUT + 10_000 }, async () => {
  const fence = await fenceFor("/vulnerable/products", "--banner");
  assert.match(fence, /\/vulnerable\/products\?category=2/);
  // What the lesson tells the room to watch: the trace strip, one sql line per query sqlmap's payloads produced.
  const cursor = await traceCursor("sqli-sqlmap", "shop", "vulnerable");
  const r = await sqlmap(fence, "sqlmap-t1");
  const queries = new Set<Record<string, unknown>>();
  try {
    await cursor.next((e) => {
      if (e["mode"] === "vulnerable" && e["kind"] === "sql" && String(e["detail"]).startsWith("SELECT name, price_sek, description FROM products WHERE category_id = ")) queries.add(e);
      return queries.size >= 20;
    }, 10_000);
  } finally {
    cursor.close();
  }
  assert.ok(queries.size >= 20, `${queries.size} sql events during the run`);
  assert.match(r.stdout, /Parameter: category \(GET\)/);
  assert.match(r.stdout, /Type: (boolean-based blind|UNION query)/);
  assert.match(r.stdout, /back-end DBMS: MySQL/);
  assert.match(r.stdout, /banner: '8\.4\./);
});

test("sqlmap lists the tables and dumps the users", { timeout: 2 * SQLMAP_TIMEOUT + 10_000 }, async () => {
  const fences = await demoFences(LESSON);
  const tables = fences.find((c) => c.includes("--tables"))!;
  const dump = fences.find((c) => c.includes("--dump"))!;
  assert.ok(tables && dump, fences.join("\n"));
  assert.match(tables, /-D nordvik/);
  assert.match(dump, /-T users -C username,email,password_hash --dump --disable-hashing/);
  const t = await sqlmap(tables, "sqlmap-t2");
  assert.match(t.stdout, /Type: UNION query/);
  for (const table of ["categories", "products", "users"]) assert.match(t.stdout, new RegExp(`\\| ${table}\\s+\\|`), `${table} in the table list`);
  const d = await sqlmap(dump, "sqlmap-t3");
  assert.match(d.stdout, /Type: UNION query/);
  assert.match(d.stdout, /admin\s*\|\s*admin@nordvik\.example\s*\|\s*fa19d0b2cf866d5eb316667e61745a6e/);
});

test("naive: sqlmap's own User-Agent is blocked, --random-agent is not", { timeout: 2 * SQLMAP_TIMEOUT + 10_000 }, async () => {
  const blocked = await fetch(`${base("naive")}/products?category=2`, { headers: { "user-agent": "sqlmap/1.9" }, signal: AbortSignal.timeout(10_000) });
  assert.equal(blocked.status, 403);
  assert.match(await blocked.text(), /Request blocked\./);
  const browser = await products("naive", "2");
  assert.equal(browser.status, 200);
  assert.equal(names(browser.text).length, 4);

  const plain = (await demoFences(LESSON)).find((c) => c.includes("/naive/products") && !c.includes("--random-agent"))!;
  assert.ok(plain, "a naive fence without --random-agent");
  const r1 = await sqlmap(plain, "sqlmap-t4");
  assert.match(r1.stdout, /403/);
  assert.doesNotMatch(r1.stdout, /Parameter: category \(GET\)/);
  assert.doesNotMatch(r1.stdout, /banner: '/);

  const r2 = await sqlmap(`${plain} --random-agent`, "sqlmap-t5");
  assert.match(r2.stdout, /Parameter: category \(GET\)/);
  assert.match(r2.stdout, /banner: '8\.4\./);
});

test("naive: the lesson's bypass line is the plain line plus --random-agent", async () => {
  const fences = (await demoFences(LESSON)).filter((c) => c.includes("/naive/products"));
  assert.equal(fences.length, 2, fences.join("\n"));
  assert.equal(fences[1], `${fences[0]} --random-agent`);
});

test("fixed: sqlmap finds nothing, and the page still works", { timeout: SQLMAP_TIMEOUT + 10_000 }, async () => {
  const r = await products("fixed", "2");
  assert.equal(r.status, 200);
  assert.equal(names(r.text).length, 4);
  assert.ok(names(r.text).includes("Wool blanket, fjord blue"));
  for (const c of ["2'", "2 OR 1=1", "2 UNION SELECT 1,2,3", "abc", "1000"]) {
    const bad = await products("fixed", c);
    assert.equal(bad.status, 400, c);
    assert.match(bad.text, /Unknown category\./, c);
  }
  // Unique per run, so an event from an earlier run in the trace history can't satisfy the check.
  const marker = `${Date.now()}x`;
  await products("fixed", marker);
  const note = await readTrace("sqli-sqlmap", (e) => e["kind"] === "note" && String(e["detail"]).includes(marker));
  assert.match(String(note["detail"]), /invalid category/);
  const fence = await fenceFor("/fixed/products");
  const s = await sqlmap(fence, "sqlmap-t6");
  assert.match(s.stdout, /all tested parameters do not appear to be injectable/);
  assert.doesNotMatch(s.stdout, /Parameter: category \(GET\)/);
});
