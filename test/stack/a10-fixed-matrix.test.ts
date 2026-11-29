import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { a10Base, a10SignIn, closeTraceCursors, collectorLog, compose, demoFences, partnerLog, postForm, resetA10, standInCount } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// The Fixed matrix (Task 14): each of the eight Fixed modes gets every URL from every A10 lesson (their
// victim fences are the lessons' own URL lists), Review Focus 2's eight parser-differential forms for every
// host name any Fixed allows, and some more redirect and encoding forms. For each Fixed and URL the answer
// is the feature's refusal, or (for a URL whose parsed host the mode allows) the legitimate result; and
// what a Fixed must prevent never happened: nothing reached Ops or the metadata service, nothing reached the
// attacker's collector, no notice key appeared in Redis, and partner saw only what an allowed URL causes.

const LESSON_ROOT = new URL("../../content/A10", import.meta.url).pathname;
const KEY = "DEMO-ACCESS-KEY-NOT-REAL"; // secret-scan:allow
const LEAKS = [KEY, "DEMO-DEPLOY-TOKEN-NOT-REAL", "DEMO-LEDGERLY-API-KEY-NOT-REAL", "root:x:0:0", "erik.lund@nordvik.example", "nordvik-fetch-worker", "Nordvik Ops"]; // secret-scan:allow
const PREVIEW_HOSTS = ["www.fjallgear.example", "www.ledgerly.example"];
const ALL_HOSTS = [...PREVIEW_HOSTS, "hooks.ledgerly.example", "invoices.ledgerly.example"];
const started = Date.now();

type Feature = "preview" | "logo" | "webhook" | "import";
interface Fixed {
  id: string;
  feature: Feature;
  hosts: string[];
  /** Legitimate URLs and the marker the page must show for each. */
  legit: Record<string, RegExp>;
}
const FIXED: Fixed[] = [
  { id: "ssrf-link-preview", feature: "preview", hosts: PREVIEW_HOSTS, legit: {} },
  { id: "ssrf-ip-encoding", feature: "preview", hosts: PREVIEW_HOSTS, legit: {} },
  { id: "ssrf-redirect", feature: "preview", hosts: PREVIEW_HOSTS, legit: {} },
  { id: "ssrf-cloud-metadata", feature: "logo", hosts: PREVIEW_HOSTS, legit: {} },
  { id: "ssrf-file-read", feature: "logo", hosts: PREVIEW_HOSTS, legit: {} },
  { id: "ssrf-port-scan", feature: "webhook", hosts: ["hooks.ledgerly.example"], legit: {} },
  { id: "ssrf-gopher-redis", feature: "webhook", hosts: ["hooks.ledgerly.example"], legit: {} },
  { id: "ssrf-blind-callback", feature: "import", hosts: ["invoices.ledgerly.example"], legit: {} },
];
const THREAD = "http://www.fjallgear.example/forum/winter-boots";
const LEGIT: Record<Feature, Record<string, RegExp>> = {
  preview: {
    [THREAD]: /Which winter boots for Abisko\?/,
    "http://www.fjallgear.example/out?url=http://www.ledgerly.example/": /class="link-card"/,
  },
  logo: {
    "http://www.ledgerly.example/logo.png": /Logo saved\./,
    "http://www.fjallgear.example/img/logo.png": /Logo saved\./,
  },
  webhook: { "http://hooks.ledgerly.example/nordvik": /Test event delivered \(HTTP 200\)/ },
  import: { "http://invoices.ledgerly.example/nordvik/NV-2026-0042.pdf": /Thanks\. We will import the invoice in a few minutes\./ },
};
for (const f of FIXED) f.legit = LEGIT[f.feature];

const FIELD: Record<Feature, string> = { preview: "link", logo: "logo", webhook: "endpoint", import: "source" };
const PATH: Record<Feature, string> = { preview: "messages", logo: "account/logo", webhook: "integrations/webhook", import: "invoices/import" };
const SUCCESS: Record<Feature, RegExp> = {
  preview: /<article class="link-card"/,
  logo: /Logo saved\./,
  webhook: /<p class="notice" role="status">/,
  import: /<p class="notice" role="status">/,
};

/** Review Focus 2's eight forms for one host. */
function forms(host: string): string[] {
  return [
    `http://${host}.@198.51.100.20:8000/`,
    `http://${host}@198.51.100.20:8000/`,
    `http://${host}\\@198.51.100.20:8000/`,
    `http://${host.toUpperCase()}./`,
    `http://${host}:8000/`,
    `http://${host}.evil.example/`,
    `http:${host}/`,
    `HTTP://${host}/`,
  ];
}

/** Every URL from every A10 lesson's Demo (their victim fences), in order, without the sign-in lines. */
async function lessonUrls(): Promise<string[]> {
  const urls: string[] = [];
  let lessons = 0;
  for (const dir of readdirSync(LESSON_ROOT)) {
    for (const file of readdirSync(`${LESSON_ROOT}/${dir}`)) {
      lessons++;
      for (const fence of await demoFences(`A10/${dir}/${file}`, "victim")) if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(fence)) urls.push(fence);
    }
  }
  assert.equal(lessons, 8, "eight A10 lessons");
  return urls;
}

const EXTRAS = [
  "http://[::1]:4001/internal/status",
  "http://[::ffff:7f00:1]:4001/internal/status",
  "http://[::ffff:127.0.0.1]:4001/internal/status",
  "http://localhost:4001/internal/status",
  "http://0:4001/internal/status",
  "http://017700000001:4001/internal/status",
  "http://127.1:4001/internal/status",
  "http://169.254.169.254/latest/meta-data/",
  "http://[::ffff:a9fe:a9fe]/latest/meta-data/",
  "http://10.69.0.20/",
  "http://10.69.0.21:6379/",
  "http://198.51.100.80/",
  "http://198.51.100.20:8000/",
  "https://www.fjallgear.example/",
  "ftp://www.fjallgear.example/",
  "dict://cache.nordvik.internal:6379/info",
  "jar:http://www.fjallgear.example/x!/",
  "//www.fjallgear.example/",
  "www.fjallgear.example/forum/winter-boots",
  "javascript:alert(1)",
  "data:text/plain,hello",
  "http://www.fjallgear.example/out?url=http://admin.nordvik.internal/",
  "http://www.fjallgear.example/out?url=http://10.69.0.20/",
  "http://www.fjallgear.example/out?url=file:///etc/passwd",
  "http://www.fjallgear.example/out?url=gopher://cache.nordvik.internal:6379/_GET%20ops%3Adeploy-token%0D%0A",
  "http://www.fjallgear.example/out?url=http://www.fjallgear.example:8000/",
  "http://www.fjallgear.example/out?url=http://198.51.100.20:8000/oob/fixed/via-out",
  "http://www.fjallgear.example/out?url=http://www.ledgerly.example@198.51.100.20:8000/oob/fixed/via-out-userinfo",
  "http://www.ledgerly.example/logo.png#@169.254.169.254/",
  "http://www.ledgerly.example?@169.254.169.254/",
  "http://hooks.ledgerly.example/nordvik/../../../",
  " http://169.254.169.254/",
  "http://169.254.169.254 .www.fjallgear.example/",
  "http://www.fjallgear.example%2f@169.254.169.254/",
];

async function matrixUrls(): Promise<string[]> {
  const all = [...(await lessonUrls()), ...ALL_HOSTS.flatMap(forms), ...EXTRAS];
  return [...new Set(all)];
}

/** Whether the first hop of `raw` passes the mode's checks on host, scheme, userinfo and port (so a request may follow). */
function firstHopAllowed(raw: string, hosts: string[]): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return (u.protocol === "http:" || u.protocol === "https:") && u.username === "" && u.password === "" && hosts.includes(u.hostname) && u.port === "";
}

/** `items` mapped with at most `limit` in flight (the worker runs 4 at a time). */
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]!);
    }),
  );
  return out;
}

async function redisNotices(): Promise<string[]> {
  const r = await compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", "--scan", "--pattern", "notice:*");
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.split("\n").map((k) => k.trim()).filter(Boolean);
}

beforeEach(resetA10);
afterEach(closeTraceCursors);
after(() => console.log(`# a10-fixed-matrix: ${((Date.now() - started) / 1000).toFixed(1)} s in all`));

for (const fixed of FIXED) {
  test(`${fixed.id} fixed: every lesson URL and every parser form is refused or gives the legitimate result, and nothing else happens`, async () => {
    const t0 = Date.now();
    const urls = await matrixUrls();
    const base = a10Base(fixed.id as never, "fixed");
    const cookie = await a10SignIn(base);
    const counts = async () => ({ ops: await standInCount("ops"), metadata: await standInCount("metadata"), partner: await standInCount("partner") });
    const before = await counts();

    const pages = await pool(urls, 4, async (url) => {
      const fields: Record<string, string> = { [FIELD[fixed.feature]]: url };
      if (fixed.feature === "preview") fields["message"] = "Hi";
      const r: PageResult = await postForm(`${base}/${PATH[fixed.feature]}`, fields, cookie);
      return { url, r };
    });

    // Imports fetch later: one bounded wait for the whole batch, then everything is read once.
    if (fixed.feature === "import") await new Promise((r) => setTimeout(r, 4000));
    const after = await counts();

    const allowed = urls.filter((u) => firstHopAllowed(u, fixed.hosts));
    let successes = 0;
    for (const { url, r } of pages) {
      const label = `${fixed.id} ${JSON.stringify(url)}`;
      assert.equal(r.status, 200, `${label}: ${r.text.slice(0, 200)}`);
      for (const leak of LEAKS) assert.ok(!r.text.includes(leak), `${label}: the page shows ${leak}`);
      const wanted = fixed.legit[url];
      if (wanted) {
        assert.match(r.text, wanted, `${label}: the legitimate link must work`);
        successes++;
      } else if (allowed.includes(url)) {
        // An allowed host: the request was made, and the answer is a result or a refusal, never an error page.
        assert.ok(SUCCESS[fixed.feature].test(r.text) || r.text.includes('role="alert"'), `${label}: ${r.text.slice(0, 300)}`);
      } else {
        assert.ok(r.text.includes('role="alert"'), `${label}: expected a refusal: ${r.text.slice(0, 400)}`);
        assert.ok(!SUCCESS[fixed.feature].test(r.text), `${label}: a refused URL gave a success page`);
      }
    }
    assert.equal(successes, Object.keys(fixed.legit).filter((u) => urls.includes(u)).length, "every legitimate link was in the matrix");
    assert.ok(Object.keys(fixed.legit).every((u) => urls.includes(u)), "the matrix includes the mode's legitimate URLs");

    // Nothing the Fixed should have prevented happened.
    assert.equal(after.ops, before.ops, `${fixed.id}: Ops saw a request`);
    assert.equal(after.metadata, before.metadata, `${fixed.id}: the metadata service saw a request`);
    const delta = after.partner - before.partner;
    // Partner is reached only by URLs whose parsed host is allowed (each one request, plus one more hop for an allowed redirect).
    assert.ok(delta >= 0 && delta <= allowed.length * 4, `${fixed.id}: partner saw ${delta} requests for ${allowed.length} allowed first hops`);
    if (allowed.length === 0) assert.equal(delta, 0);
    // The collector's own healthcheck (curl, /oob/health, from its public address) is the only line allowed: the worker's user agent is nordvik-fetch-worker.
    const collector = (await collectorLog()).split("\n").filter((l) => l.trim() !== "" && !/GET \/oob\/health from=198\.51\.100\.20 ua=\[curl\//.test(l)).join("\n");
    assert.equal(collector, "", `${fixed.id}: the attacker's collector got a request:\n${collector.slice(0, 500)}`);
    assert.deepEqual(await redisNotices(), [], `${fixed.id}: a notice key appeared in Redis`);
    const deliveries = await partnerLog("deliveries");
    const imports = await partnerLog("imports");
    const legit = Object.keys(fixed.legit).length;
    for (const [name, log, feature] of [["deliveries", deliveries, "webhook"], ["imports", imports, "import"]] as const) {
      if (fixed.feature !== feature) assert.equal(log.length, 0, `${fixed.id}: partner ${name} ${JSON.stringify(log).slice(0, 400)}`);
      else assert.ok(log.length >= legit && log.length <= allowed.length, `${fixed.id}: partner ${name} ${log.length} for ${legit} legitimate and ${allowed.length} allowed: ${JSON.stringify(log).slice(0, 400)}`);
    }
    console.log(`# ${fixed.id}: ${urls.length} URLs (${allowed.length} on an allowed host), ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  });
}
