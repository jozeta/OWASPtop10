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
/** The feature's refusal text, exactly as its fixed.ts and the lessons have it (the same for every refused URL of a feature). */
const REFUSED: Record<Feature, string> = {
  preview: "We show previews for links to www.fjallgear.example and www.ledgerly.example.",
  logo: "We import logos from www.fjallgear.example and www.ledgerly.example.",
  webhook: "Webhooks can only go to a registered integration (hooks.ledgerly.example).",
  import: "We import invoices only from invoices.ledgerly.example.",
};
const REDIRECT_REFUSED = "That link redirects to an address we do not preview."; // only ssrf-redirect
const NOT_AN_IMAGE = "That link did not give us a PNG, JPEG or GIF image.";
const NOT_REACHED: Record<Feature, string> = { preview: "That link could not be previewed.", logo: "That link could not be imported.", webhook: "We could not deliver the test event.", import: "" };
const THANKS = /Thanks\. We will import the invoice in a few minutes\./;
const alertWith = (text: string) => new RegExp(`<p class="alert" role="alert">${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</p>`);
// The mode under test; only a temporary override proves the matrix fails against Naive or Vulnerable.
const MODE = "fixed";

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

// Every victim URL the eight lessons had before their Demos were shortened (demo-polish Task 13): the
// lessons now show fewer refusals in Fixed, and the matrix keeps sending every one of them.
const EARLIER_LESSON_URLS = [
  "http://198.51.100.20:8000/oob/vulnerable/NV-2026-0042.pdf",
  "http://198.51.100.20:8000/oob/naive/NV-2026-0042.pdf",
  "http://invoices.ledgerly.example@198.51.100.20:8000/oob/naive/NV-2026-0042.pdf",
  "http://198.51.100.20:8000/oob/fixed/NV-2026-0042.pdf",
  "http://invoices.ledgerly.example@198.51.100.20:8000/oob/fixed/NV-2026-0042.pdf",
  "http://invoices.ledgerly.example/nordvik/NV-2026-0042.pdf",
  "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
  "http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker",
  "http://instance-data/latest/meta-data/iam/security-credentials/nordvik-fetch-worker",
  "http://www.ledgerly.example/logo.png",
  "http://127.0.0.1:4001/internal/status",
  "http://2130706433:4001/internal/status",
  "http://0x7f000001:4001/internal/status",
  "http://0177.0.0.1:4001/internal/status",
  "http://www.fjallgear.example/forum/winter-boots",
  "http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker",
  "http://www.fjallgear.example/out?url=http://www.ledgerly.example/",
  "http://admin.nordvik.internal/",
  "http://admin.nordvik.internal/customers",
  "http://admin.nordvik.internal./",
  "file:///etc/passwd",
  "file:///proc/self/environ",
  "file:///proc/self/environ#.png",
  "FILE:///etc/passwd",
  "http://www.fjallgear.example/img/logo.png",
  "http://10.69.0.20:81/",
  "http://10.69.0.30/",
  "http://10.69.0.21:6379/",
  "http://hooks.ledgerly.example/nordvik",
  "gopher://cache.nordvik.internal:6379/_SCAN%200%20COUNT%20100%0D%0AQUIT%0D%0A",
  "gopher://cache.nordvik.internal:6379/_GET%20ops%3Adeploy-token%0D%0AQUIT%0D%0A",
  "gopher://cache.nordvik.internal:6379/_SET%20notice%3Assrf-gopher-redis%2Fvulnerable%20%22Nordvik%20has%20a%20new%20bank%20account.%20Pay%20invoices%20to%20SE00%200000%200000%200000%200000%200000.%22%0D%0AQUIT%0D%0A",
  "GOPHER://cache.nordvik.internal:6379/_GET%20ops%3Adeploy-token%0D%0AQUIT%0D%0A",
  "GOPHER://cache.nordvik.internal:6379/_SET%20notice%3Assrf-gopher-redis%2Fnaive%20%22Nordvik%20has%20a%20new%20bank%20account.%20Pay%20invoices%20to%20SE00%200000%200000%200000%200000%200000.%22%0D%0AQUIT%0D%0A",
  "GOPHER://cache.nordvik.internal:6379/_SET%20notice%3Assrf-gopher-redis%2Ffixed%20%22Nordvik%20has%20a%20new%20bank%20account.%20Pay%20invoices%20to%20SE00%200000%200000%200000%200000%200000.%22%0D%0AQUIT%0D%0A",
];

async function matrixUrls(): Promise<string[]> {
  const all = [...(await lessonUrls()), ...EARLIER_LESSON_URLS, ...ALL_HOSTS.flatMap(forms), ...EXTRAS];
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


/** The one answer the page must give for `url` on `fixed`: the feature's own refusal text, or the real result of an allowed host and path. */
function expected(fixed: Fixed, url: string): RegExp {
  const legit = fixed.legit[url];
  if (legit) return legit;
  if (!firstHopAllowed(url, fixed.hosts)) return alertWith(REFUSED[fixed.feature]);
  const u = new URL(url);
  switch (fixed.feature) {
    case "preview": {
      if (u.protocol === "https:") return alertWith(NOT_REACHED.preview); // partner listens on port 80 only
      const target = u.pathname === "/out" ? u.searchParams.get("url") : null;
      if (target !== null && !firstHopAllowed(target, fixed.hosts)) return alertWith(fixed.id === "ssrf-redirect" ? REDIRECT_REFUSED : REFUSED.preview);
      return /<article class="link-card"/;
    }
    case "logo": {
      if (u.protocol === "https:") return alertWith(NOT_REACHED.logo);
      const target = u.pathname === "/out" ? u.searchParams.get("url") : null;
      if (target !== null && !firstHopAllowed(target, fixed.hosts)) return alertWith(REFUSED.logo);
      return u.pathname.endsWith("/logo.png") ? /Logo saved\./ : alertWith(NOT_AN_IMAGE);
    }
    case "webhook":
      return /<p class="notice" role="status">Test event delivered \(HTTP \d{3}\)\.<\/p>/;
    case "import":
      return THANKS;
  }
}

/** Requests partner should have seen for `urls`: one per allowed first hop on http, plus the hop after an allowed /out redirect. */
function expectedPartnerHits(fixed: Fixed, urls: string[]): number {
  let n = 0;
  for (const url of urls) {
    if (!firstHopAllowed(url, fixed.hosts)) continue;
    const u = new URL(url);
    if (u.protocol !== "http:") continue;
    n++;
    const target = u.pathname === "/out" ? u.searchParams.get("url") : null;
    if (target !== null && firstHopAllowed(target, fixed.hosts)) n++;
  }
  return n;
}

const redisKeys = async (): Promise<string[]> => {
  const r = await compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", "--scan");
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.split("\n").map((k) => k.trim()).filter(Boolean).sort();
};

/** The collector's lines, without its own healthcheck (a whole-line match: curl, from its public address, /oob/health). */
const HEALTHCHECK = /^\S+ GET \/oob\/health from=198\.51\.100\.20 ua=\[curl\/[^\]]*\] auth=\[\]$/;
const collectorHits = async (): Promise<string[]> => (await collectorLog()).split("\n").map((l) => l.trim()).filter((l) => l !== "" && !HEALTHCHECK.test(l));

interface World {
  ops: number;
  metadata: number;
  partner: number;
  collector: string[];
  redis: string[];
  deliveries: number;
  imports: number;
}
async function world(): Promise<World> {
  return {
    ops: await standInCount("ops"),
    metadata: await standInCount("metadata"),
    partner: await standInCount("partner"),
    collector: await collectorHits(),
    redis: await redisKeys(),
    deliveries: (await partnerLog("deliveries")).length,
    imports: (await partnerLog("imports")).length,
  };
}

beforeEach(resetA10);
afterEach(closeTraceCursors);
after(() => console.log(`# a10-fixed-matrix: ${((Date.now() - started) / 1000).toFixed(1)} s in all`));

for (const fixed of FIXED) {
  test(`${fixed.id} fixed: every lesson URL and every parser form is refused or gives the legitimate result, and nothing else happens`, async () => {
    const t0 = Date.now();
    const urls = await matrixUrls();
    const base = a10Base(fixed.id as never, MODE as never);
    const cookie = await a10SignIn(base);
    const send = async (url: string): Promise<PageResult> => {
      const fields: Record<string, string> = { [FIELD[fixed.feature]]: url };
      if (fixed.feature === "preview") fields["message"] = "Hi";
      return postForm(`${base}/${PATH[fixed.feature]}`, fields, cookie);
    };
    const before = await world();
    assert.deepEqual(before.collector, [], "the collector starts empty");

    const pages = await pool(urls, 4, async (url) => ({ url, r: await send(url) }));

    // What the batch should have caused, given the URLs whose first hop the mode allows.
    const wantPartner = expectedPartnerHits(fixed, urls);
    const allowedHttp = urls.filter((u) => firstHopAllowed(u, fixed.hosts) && new URL(u).protocol === "http:");
    const want = {
      // Partner's two logs keep only the real endpoints (POST /nordvik, GET /nordvik/<invoice>.pdf), not every path of the host.
      deliveries: fixed.feature === "webhook" ? allowedHttp.filter((u) => new URL(u).pathname === "/nordvik").length : 0,
      imports: fixed.feature === "import" ? allowedHttp.filter((u) => new URL(u).pathname === "/nordvik/NV-2026-0042.pdf").length : 0,
    };
    // Imports fetch after the answer: poll (bounded) until partner's log has them all and nothing has changed for two polls.
    let now = await world();
    if (fixed.feature === "import") {
      const deadline = Date.now() + 12_000;
      let stable = 0;
      for (let last = JSON.stringify(now); stable < 2 && Date.now() < deadline; ) {
        await new Promise((r) => setTimeout(r, 750));
        now = await world();
        const key = JSON.stringify(now);
        stable = key === last && now.imports - before.imports >= want.imports ? stable + 1 : 0;
        last = key;
      }
    }

    // Every page first: the refusal's own text (or the real result), and no secret anywhere.
    for (const { url, r } of pages) {
      const label = `${fixed.id} ${JSON.stringify(url)}`;
      assert.equal(r.status, 200, `${label}: ${r.text.slice(0, 200)}`);
      for (const leak of LEAKS) assert.ok(!r.text.includes(leak), `${label}: the page shows ${leak}`);
      assert.match(r.text, expected(fixed, url), `${label}: ${r.text.replace(/\s+/g, " ").slice(0, 400)}`);
    }
    assert.ok(Object.keys(fixed.legit).every((u) => urls.includes(u)), "the matrix includes the mode's legitimate URLs");

    // Then what must not have happened. A mismatch names the URL that caused it by sending the URLs one at a time.
    const culprit = async (metric: (w: World) => string): Promise<string> => {
      for (const url of urls) {
        const w0 = metric(await world());
        await send(url);
        if (fixed.feature === "import") await new Promise((r) => setTimeout(r, 1500));
        if (metric(await world()) !== w0) return url;
      }
      return "(none of the URLs alone)";
    };
    const check = async (what: string, ok: boolean, metric: (w: World) => string) => {
      if (!ok) assert.fail(`${fixed.id}: ${what}; first URL that does it alone: ${await culprit(metric)}`);
    };
    await check("Ops saw a request", now.ops === before.ops, (w) => String(w.ops));
    await check("the metadata service saw a request", now.metadata === before.metadata, (w) => String(w.metadata));
    await check(`partner saw ${now.partner - before.partner} requests, expected ${wantPartner}`, now.partner - before.partner === wantPartner, (w) => String(w.partner));
    await check(`the attacker's collector got: ${now.collector.join(" / ").slice(0, 400)}`, now.collector.length === 0, (w) => w.collector.join("\n"));
    await check(`Redis keys changed: ${JSON.stringify(before.redis)} -> ${JSON.stringify(now.redis)}`, JSON.stringify(now.redis) === JSON.stringify(before.redis), (w) => w.redis.join(","));
    await check(`partner deliveries ${now.deliveries - before.deliveries}, expected ${want.deliveries}`, now.deliveries - before.deliveries === want.deliveries, (w) => String(w.deliveries));
    await check(`partner imports ${now.imports - before.imports}, expected ${want.imports}`, now.imports - before.imports === want.imports, (w) => String(w.imports));
    console.log(`# ${fixed.id}: ${urls.length} URLs (${allowedHttp.length} allowed first hops), ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  });
}
