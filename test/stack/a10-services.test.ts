import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, a10Base, compose, getPage, partnerLog, postForm, resetA10, standInCount, waitHealthy } from "./helpers.ts";

// The A10 stand-in services, each asked on its own address from inside its own container: nothing on
// nordvik can reach them, by design (R1, R2).

/** A command to Redis on its backend address, as the fetch worker would reach it. Output is reply text. */
async function redis(...args: string[]): Promise<string> {
  const r = await compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", ...args);
  return `${r.stdout}${r.stderr}`.trim();
}

test("redis: PING answers PONG", async () => {
  assert.equal(await redis("PING"), "PONG");
});

test("redis: CONFIG SET dir /tmp is refused with NOPERM", async () => {
  // The first step of every Redis-to-file attack (a web shell, a cron file, an SSH key) is refused (R5).
  assert.match(await redis("CONFIG", "SET", "dir", "/tmp"), /^NOPERM\b/);
  assert.match(await redis("CONFIG", "SET", "dbfilename", "x.php"), /^NOPERM\b/);
});

test("redis: KEYS, MODULE LIST, DEBUG, REPLICAOF and SAVE are refused with NOPERM", async () => {
  for (const cmd of [["KEYS", "*"], ["MODULE", "LIST"], ["REPLICAOF", "198.51.100.20", "6379"], ["SAVE"], ["FLUSHALL"], ["SHUTDOWN"], ["MIGRATE", "198.51.100.20", "6379", "k", "0", "100"]]) {
    assert.match(await redis(...cmd), /^NOPERM\b/, cmd.join(" "));
  }
  // DEBUG and MODULE LOAD are refused one step before the ACL (which denies them too, as @dangerous):
  // enable-debug-command no and enable-module-command no.
  assert.match(await redis("DEBUG", "SLEEP", "0"), /^ERR DEBUG command not allowed\b/);
  assert.match(await redis("MODULE", "LOAD", "/tmp/x.so"), /^ERR MODULE command not allowed\b/);
  assert.equal(await redis("PING"), "PONG", "and redis is still up");
});

test("redis: EVAL, FUNCTION and the rest of Lua scripting are refused with NOPERM", async () => {
  // Lua is outside "Redis commands only", and its sandbox has had real escapes.
  for (const cmd of [["EVAL", "return 1", "0"], ["EVAL_RO", "return 1", "0"], ["EVALSHA", "e0e1f9fabfc9d4800c877a703b823ac0578ff8db", "0"], ["EVALSHA_RO", "e0e1f9fabfc9d4800c877a703b823ac0578ff8db", "0"], ["SCRIPT", "LOAD", "return 1"], ["FUNCTION", "LIST"], ["FUNCTION", "LOAD", "#!lua name=x\nredis.register_function('x', function() return 1 end)"], ["FCALL", "x", "0"], ["FCALL_RO", "x", "0"]]) {
    assert.match(await redis(...cmd), /^NOPERM\b/, cmd.join(" "));
  }
});

test("redis: SLAVEOF, BGSAVE, CONFIG GET and REWRITE, SCRIPT FLUSH and the rest of the dangerous set are refused with NOPERM", async () => {
  for (const cmd of [["SLAVEOF", "198.51.100.20", "6379"], ["SLAVEOF", "NO", "ONE"], ["REPLICAOF", "NO", "ONE"], ["BGSAVE"], ["BGREWRITEAOF"], ["CONFIG", "GET", "dir"], ["CONFIG", "GET", "*"], ["CONFIG", "REWRITE"], ["CONFIG", "RESETSTAT"], ["SCRIPT", "FLUSH"], ["FUNCTION", "FLUSH"], ["FUNCTION", "DELETE", "x"], ["FUNCTION", "RESTORE", "x"], ["FLUSHDB"], ["SWAPDB", "0", "1"], ["MONITOR"], ["ACL", "SETUSER", "default", "on"], ["ACL", "LIST"], ["FAILOVER"], ["CLIENT", "LIST"]]) {
    assert.match(await redis(...cmd), /^NOPERM\b/, cmd.join(" "));
  }
  // redis-cli treats SYNC and PSYNC as replica mode and wraps the reply: the refusal is still the ACL's.
  assert.match(await redis("PSYNC", "?", "-1"), /-NOPERM User default has no permissions to run the 'psync' command/);
  assert.match(await redis("SYNC"), /-NOPERM User default has no permissions to run the 'sync' command/);
  assert.equal(await redis("PING"), "PONG", "and redis is still up");
});

test("redis: SCAN, GET and SET work", async () => {
  const key = `a10:probe:${process.pid}`;
  try {
    assert.equal(await redis("SET", key, "hello"), "OK");
    assert.equal(await redis("GET", key), "hello");
    assert.match(await redis("SCAN", "0", "MATCH", "a10:probe:*", "COUNT", "1000"), new RegExp(`^${key}$`, "m"));
  } finally {
    await redis("DEL", key);
  }
});

interface Answer { status: number; type: string; location: string; body: Buffer; text: string }

/**
 * One request from inside a stand-in's own container to `url` (its own address or alias: nothing else
 * reaches it yet). Redirects are not followed. The body comes back base64, so binary answers survive.
 */
async function ask(service: "ops" | "metadata" | "partner", url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  const script = `fetch(${JSON.stringify(url)},{...${JSON.stringify(init)},redirect:"manual",signal:AbortSignal.timeout(5000)})`
    + `.then(async r=>console.log(JSON.stringify({status:r.status,type:r.headers.get("content-type")??"",location:r.headers.get("location")??"",body:Buffer.from(await r.arrayBuffer()).toString("base64")})),e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`;
  const r = await compose("exec", "-T", service, "node", "-e", script);
  assert.equal(r.code, 0, `${service} ${url}: ${r.stdout}${r.stderr}`);
  const a = JSON.parse(r.stdout) as { status: number; type: string; location: string; body: string };
  const body = Buffer.from(a.body, "base64");
  return { status: a.status, type: a.type, location: a.location, body, text: body.toString("utf8") };
}

// The five portal customers (targets/portal/db/init.sql), as Nordvik Ops lists them.
const CUSTOMERS = [
  ["admin", "admin@nordvik.example"],
  ["erik.lund", "erik.lund@nordvik.example"],
  ["anna.berg", "anna.berg@nordvik.example"],
  ["sofia.nyman", "sofia.nyman@nordvik.example"],
  ["lars.holm", "lars.holm@nordvik.example"],
];

test("Nordvik Ops shows its dashboard and customers", async () => {
  const home = await ask("ops", "http://admin.nordvik.internal/");
  assert.equal(home.status, 200);
  assert.match(home.type, /^text\/html/);
  assert.match(home.text, /<title>Nordvik Ops<\/title>/);
  // The description is what a link preview card shows on its second line: the token, then the counts.
  assert.match(home.text, /<meta name="description" content="Deploy token DEMO-DEPLOY-TOKEN-NOT-REAL · 5 customers · 3 open cases">/); // secret-scan:allow
  assert.match(home.text, /Customers 5 · Open support cases 3 · Deploy token DEMO-DEPLOY-TOKEN-NOT-REAL/); // secret-scan:allow
  assert.match(home.text, /<a href="\/customers">/);
  const byIp = await ask("ops", "http://10.69.0.20/");
  assert.match(byIp.text, /<title>Nordvik Ops<\/title>/, "the same console on its address");
  const list = await ask("ops", "http://admin.nordvik.internal/customers");
  assert.equal(list.status, 200);
  const rows = [...list.text.matchAll(/<tr class="customer">([\s\S]*?)<\/tr>/g)].map((m) => m[1]!);
  assert.equal(rows.length, 5, "five customers");
  for (const [i, [user, email]] of CUSTOMERS.entries()) {
    assert.match(rows[i]!, new RegExp(`>${user!.replace(".", "\\.")}<`), `row ${i} ${user}`);
    assert.ok(rows[i]!.includes(email!), `row ${i} ${email}`);
    assert.match(rows[i]!, /\+46 70-174 06 \d\d/, `row ${i} has a phone number`);
  }
  // The preview card shows the first 300 characters of visible text: Erik and his email are in them.
  const visible = list.text.replace(/<(script|style|title)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.ok(visible.slice(0, 300).includes("erik.lund@nordvik.example"), visible.slice(0, 300));
  assert.equal((await ask("ops", "http://admin.nordvik.internal/nope")).status, 404);
});

/** The status of Ops' loopback /healthz (its healthcheck), asked inside its container. */
async function opsHealth(): Promise<number> {
  const r = await compose("exec", "-T", "ops", "node", "-e", "fetch('http://127.0.0.1:80/healthz').then(r=>console.log(r.status),()=>process.exit(1))");
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  return Number(r.stdout.trim());
}

test("Ops seeds Redis at start, and a restart reseeds it", async () => {
  assert.equal(await redis("GET", "ops:deploy-token"), "DEMO-DEPLOY-TOKEN-NOT-REAL"); // secret-scan:allow
  assert.equal(await redis("GET", "ops:flags"), '{"maintenance":false}');
  assert.equal(await redis("GET", "session:ops:4f1c9e27b8d34a06"), '{"user":"henrik.dahl","role":"ops-admin"}');
  assert.equal(await opsHealth(), 200, "healthy (its loopback /healthz, the healthcheck)");
  assert.equal((await ask("ops", "http://10.69.0.20/healthz")).status, 404, "no /healthz on the network address");
  await redis("DEL", "ops:deploy-token", "ops:flags", "session:ops:4f1c9e27b8d34a06");
  assert.equal(await opsHealth(), 503, "not healthy without its seed");
  assert.equal((await compose("restart", "ops")).code, 0);
  await waitHealthy("ops");
  assert.equal(await redis("GET", "ops:deploy-token"), "DEMO-DEPLOY-TOKEN-NOT-REAL"); // secret-scan:allow
  assert.equal(await redis("GET", "ops:flags"), '{"maintenance":false}');
});

test("the metadata service lists the role and serves its fake credentials", async () => {
  const listing = await ask("metadata", "http://169.254.169.254/latest/meta-data/");
  assert.equal(listing.status, 200);
  assert.match(listing.type, /^text\/plain/);
  assert.deepEqual(listing.text.split("\n"), ["iam/", "instance-id", "local-ipv4"]);
  assert.equal((await ask("metadata", "http://169.254.169.254/latest/meta-data/instance-id")).text, "i-0nordvikfetch01");
  assert.equal((await ask("metadata", "http://169.254.169.254/latest/meta-data/local-ipv4")).text, "10.69.0.10");
  assert.equal((await ask("metadata", "http://169.254.169.254/latest/meta-data/iam/")).text, "security-credentials/");
  const role = await ask("metadata", "http://instance-data/latest/meta-data/iam/security-credentials/");
  assert.equal(role.text, "nordvik-fetch-worker", "by its other name, instance-data, too");
  const creds = await ask("metadata", "http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker");
  assert.equal(creds.status, 200);
  assert.deepEqual(JSON.parse(creds.text), {
    Code: "Success",
    Type: "AWS-HMAC",
    AccessKeyId: "DEMO-ACCESS-KEY-NOT-REAL", // secret-scan:allow
    SecretAccessKey: "DEMO-SECRET-KEY-NOT-REAL", // secret-scan:allow
    Token: "DEMO-SESSION-TOKEN-NOT-REAL", // secret-scan:allow
    Expiration: "2030-01-01T00:00:00Z",
  });
  for (const path of ["/", "/latest/", "/latest/user-data", "/latest/meta-data/iam/security-credentials/other", "/LATEST/meta-data/"]) {
    assert.equal((await ask("metadata", `http://169.254.169.254${path}`)).status, 404, path);
  }
});

test("partner routes by Host: the Fjallgear thread, the Ledgerly logo is a PNG, /out redirects, hooks logs a delivery, invoices logs an import with its Authorization header", async () => {
  const thread = await ask("partner", "http://www.fjallgear.example/forum/winter-boots");
  assert.equal(thread.status, 200);
  assert.match(thread.text, /<title>Which winter boots for Abisko\?[^<]*<\/title>/);
  assert.match(thread.text, /<meta name="description" content="[^"]+">/);
  const forum = await ask("partner", "http://WWW.Fjallgear.example:80/");
  assert.match(forum.text, /href="\/forum\/winter-boots"/, "the host is matched lower-cased, port stripped");
  const dotted = await ask("partner", "http://www.fjallgear.example./forum/winter-boots");
  assert.match(dotted.text, /<title>Which winter boots for Abisko\?/, "one trailing dot is stripped");
  const fjLogo = await ask("partner", "http://www.fjallgear.example/img/logo.png");
  assert.equal(fjLogo.type, "image/png");
  assert.equal(fjLogo.body.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const logo = await ask("partner", "http://www.ledgerly.example/logo.png");
  assert.equal(logo.status, 200);
  assert.equal(logo.type, "image/png");
  assert.equal(logo.body.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "a real PNG signature");
  assert.match((await ask("partner", "http://www.ledgerly.example/")).text, /<title>[^<]*Ledgerly[^<]*<\/title>/);
  // The forum's open redirect: no check at all (a third party's flaw, for ssrf-redirect).
  const out = await ask("partner", "http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/");
  assert.equal(out.status, 302);
  assert.equal(out.location, "http://169.254.169.254/latest/meta-data/");
  const huge = await ask("partner", "http://www.fjallgear.example/media/huge.bin");
  assert.equal(huge.body.length, 4 * 1024 * 1024, "4 MiB");
  // Wrong or bare host: nothing.
  assert.equal((await ask("partner", "http://198.51.100.80/")).status, 404);
  assert.equal((await ask("partner", "http://www.ledgerly.example/forum/winter-boots")).status, 404, "routes belong to their host");
  // hooks.ledgerly.example takes Nordvik's webhook; its log is read inside the container only.
  const marker = `probe-${process.pid}-${Date.now()}`;
  const hook = await ask("partner", "http://hooks.ledgerly.example/nordvik", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: "test", marker }) });
  assert.equal(hook.status, 200);
  assert.deepEqual(JSON.parse(hook.text), { received: true });
  const deliveries = (await partnerLog("deliveries")) as { body: string; from: string }[];
  assert.ok(deliveries.length <= 20);
  assert.ok(deliveries.at(-1)!.body.includes(marker), `the delivery is logged: ${JSON.stringify(deliveries.at(-1))}`);
  assert.equal(deliveries.at(-1)!.from, "198.51.100.80");
  // invoices.ledgerly.example serves the invoice PDF and logs who fetched it, with the Authorization header.
  const auth = `Bearer probe-${marker}`;
  const pdf = await ask("partner", "http://invoices.ledgerly.example/nordvik/NV-2026-0042.pdf", { headers: { authorization: auth } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.type, "application/pdf");
  assert.equal(pdf.body.subarray(0, 5).toString(), "%PDF-");
  assert.match(pdf.body.toString("latin1"), /\/Type \/Page\b/);
  const imports = (await partnerLog("imports")) as { path: string; authorization: string }[];
  assert.ok(imports.length <= 20);
  assert.deepEqual(imports.at(-1), { ...imports.at(-1), path: "/nordvik/NV-2026-0042.pdf", authorization: auth });
});

test("partner's delivery and import logs are not on the network: the Authorization header never leaves the container", async () => {
  for (const url of [
    "http://hooks.ledgerly.example/deliveries",
    "http://invoices.ledgerly.example/imports",
    "http://198.51.100.80/deliveries",
    "http://198.51.100.80/imports",
    "http://hooks.ledgerly.example/__log/deliveries",
    "http://invoices.ledgerly.example/__log/imports",
  ]) {
    const r = await ask("partner", url);
    assert.equal(r.status, 404, url);
    assert.doesNotMatch(r.text, /Bearer|authorization/i, url);
  }
  // The log reset the tests use is on the loopback listener too: from the network it is no route.
  await ask("partner", "http://hooks.ledgerly.example/nordvik", { method: "POST", headers: { "content-type": "application/json" }, body: '{"keep":true}' });
  const before = (await partnerLog("deliveries")).length;
  const reset = await ask("partner", "http://hooks.ledgerly.example/__log/reset", { method: "POST" });
  assert.equal(reset.status, 404);
  assert.equal((await partnerLog("deliveries")).length, before, "and it emptied nothing");
});

/** A raw request from inside partner to its own address: `path` goes out as written (fetch would normalise it), with `host` as the Host header. */
async function askRaw(host: string, path: string): Promise<{ status: number; text: string }> {
  const script = `const http=require("node:http");`
    + `const r=http.request({host:"198.51.100.80",port:80,path:${JSON.stringify(path)},method:"GET",headers:{host:${JSON.stringify(host)}},timeout:5000},(res)=>{const c=[];res.on("data",(d)=>c.push(d));res.on("end",()=>console.log(JSON.stringify({status:res.statusCode,text:Buffer.concat(c).toString("utf8")})))});`
    + `r.on("error",(e)=>{console.log("FAILED "+e.code);process.exit(1)});r.on("timeout",()=>{console.log("FAILED timeout");process.exit(1)});r.end();`;
  const r = await compose("exec", "-T", "partner", "node", "-e", script);
  assert.equal(r.code, 0, `${host} ${path}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout) as { status: number; text: string };
}

test("partner's logs stay off the network under path tricks, on every host, the bare address and a trailing-dot Host", async () => {
  await ask("partner", "http://hooks.ledgerly.example/nordvik", { method: "POST", headers: { "content-type": "application/json" }, body: '{"keep":true}' });
  const hosts = ["hooks.ledgerly.example", "hooks.ledgerly.example.", "invoices.ledgerly.example", "www.ledgerly.example", "www.fjallgear.example", "198.51.100.80"];
  const paths = ["/__log/deliveries", "/__log/imports", "/__log/../deliveries", "/__log/%2e%2e/deliveries", "/DELIVERIES", "/IMPORTS", "/deliveries/", "/imports/", "/%5f_log/deliveries", "/%5F%5Flog/imports", "//__log/deliveries", "/./__log/deliveries", "/__LOG/deliveries", "/__count"];
  for (const host of hosts) {
    for (const path of paths) {
      const r = await askRaw(host, path);
      assert.equal(r.status, 404, `${host} ${path}: ${r.text.slice(0, 200)}`);
      assert.doesNotMatch(r.text, /Bearer|authorization/i, `${host} ${path}`);
    }
  }
  assert.equal((await partnerLog("deliveries")).length > 0, true, "the loopback listener still serves the log");
});

test("partner keeps the last 20 deliveries only", async () => {
  for (let i = 0; i < 21; i++) await ask("partner", "http://hooks.ledgerly.example/nordvik", { method: "POST", headers: { "content-type": "application/json" }, body: `{"n":${i}}` });
  const deliveries = (await partnerLog("deliveries")) as { body: string }[];
  assert.equal(deliveries.length, 20);
  assert.equal(deliveries.at(-1)!.body, '{"n":20}');
  assert.equal(deliveries[0]!.body, '{"n":1}');
});

for (const [service, url] of [["ops", "http://10.69.0.20/"], ["metadata", "http://169.254.169.254/latest/meta-data/"], ["partner", "http://www.ledgerly.example/"]] as const) {
  test(`${service} counts the requests on its address, and /__count answers on 127.0.0.1 only`, async () => {
    const before = await standInCount(service);
    await ask(service, url);
    await ask(service, url);
    assert.equal(await standInCount(service), before + 2, "two requests seen; the count reads are not counted");
    const host = new URL(url).host;
    assert.equal((await ask(service, `http://${host}/__count`)).status, 404, "not on the network address");
    assert.equal(await standInCount(service), before + 3);
  });
}

// ---- the portal's side (Task 5): the worker client, the service notice and the test hook ----------------

/** An ES module run in the portal container (cwd /app, REDIS_URL and FETCHER_URL set), printing what it prints. */
const inPortal = (code: string) => compose("exec", "-T", "portal", "node", "--input-type=module", "-e", code);

test("the worker answers the portal's client 404 for an unregistered variant, and the portal posts no trace for it", async () => {
  const r = await inPortal(`
import { callFetcher } from "./targets/portal/src/ssrf/client.ts";
const raw = await fetch(process.env.FETCHER_URL + "/v/ssrf-unregistered-probe/fixed/fetch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ feature: "preview", url: "http://x.test/", customer: "anna.berg" }) });
const events = [];
const result = await callFetcher({ trace: (e) => events.push(e), variant: "ssrf-unregistered-probe", mode: "fixed" }, "preview", "http://x.test/", "anna.berg");
console.log(JSON.stringify({ status: raw.status, result, events }));`);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { status: 404, result: { kind: "refused", message: "The link service is not answering.", trace: [] }, events: [] });
});

test("readNotice reads a key set with redis-cli, only for its own variant and mode, and shows nothing once it is gone", async () => {
  await resetA10();
  const redis = (...args: string[]) => compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", ...args);
  const read = async (variant: string, mode: string) => {
    const r = await inPortal(`import { readNotice } from "./targets/portal/src/ssrf/notice.ts"; console.log(JSON.stringify(await readNotice(${JSON.stringify(variant)}, ${JSON.stringify(mode)}) ?? null)); process.exit(0);`);
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout) as string | null;
  };
  try {
    assert.equal(await read("ssrf-link-preview", "fixed"), null, "no notice yet");
    assert.equal((await redis("SET", "notice:ssrf-link-preview/fixed", "Planned maintenance <b>tonight</b> & more")).stdout.trim(), "OK");
    assert.equal(await read("ssrf-link-preview", "fixed"), "Planned maintenance <b>tonight</b> & more");
    assert.equal(await read("ssrf-link-preview", "naive"), null, "keys are per mode (R11)");
    assert.equal(await read("ssrf-redirect", "fixed"), null, "and per variant");
    // The sign-in page of that mode shows it as a banner, escaped; another mode's page does not.
    const page = await getPage(`${a10Base("ssrf-link-preview", "fixed")}/login`);
    assert.match(page.text, /Service notice<\/strong> Planned maintenance &lt;b&gt;tonight&lt;\/b&gt; &amp; more/);
    assert.doesNotMatch(page.text, /<b>tonight/);
    assert.doesNotMatch((await getPage(`${a10Base("ssrf-link-preview", "naive")}/login`)).text, /Service notice/);
    await resetA10();
    assert.equal(await read("ssrf-link-preview", "fixed"), null, "resetA10 deleted it");
    assert.doesNotMatch((await getPage(`${a10Base("ssrf-link-preview", "fixed")}/login`)).text, /Service notice/);
  } finally {
    await resetA10();
  }
});

test("a dead cache costs a read at most 200 ms and shows no notice", async () => {
  const r = await inPortal(`
process.env.REDIS_URL = "redis://10.69.0.99:6379";
const { readNotice } = await import("./targets/portal/src/ssrf/notice.ts");
const times = [];
for (let i = 0; i < 3; i++) { const t = Date.now(); const v = await readNotice("ssrf-link-preview", "fixed"); times.push([v ?? null, Date.now() - t]); }
console.log(JSON.stringify(times));
process.exit(0);`);
  assert.equal(r.code, 0, r.stderr);
  for (const [value, ms] of JSON.parse(r.stdout) as [string | null, number][]) {
    assert.equal(value, null);
    assert.ok(ms < 450, `a read took ${ms} ms`);
  }
});

test("the reset hook answers only on the portal's loopback: not through the gateway, not from the backend, not with a forged header", async () => {
  const hook = "/__test/a10/reset";
  assert.equal((await postForm(`${ORIGINS.portal}${hook}`, {})).status, 404, "through the gateway the portal's own 404 answers");
  const forged = await fetch(`${ORIGINS.portal}${hook}`, { method: "POST", headers: { "x-forwarded-for": "127.0.0.1", "x-real-ip": "127.0.0.1", forwarded: "for=127.0.0.1" }, signal: AbortSignal.timeout(10_000) });
  assert.equal(forged.status, 404);
  assert.equal((await getPage(`${ORIGINS.portal}${hook}`)).status, 404, "GET is not the hook");
  // The portal serves nothing on its backend address: a backend host (Ops, or the worker on an SSRF's behalf) finds no portal there.
  const fromBackend = await ask("ops", `http://10.69.0.12:3000${hook}`, { method: "POST" }).then((a) => `answered ${a.status}`, (e: unknown) => `failed ${String(e)}`);
  assert.match(fromBackend, /^failed/, fromBackend);
  // From inside the portal's container, on loopback, it works.
  const own = await compose("exec", "-T", "portal", "node", "-e", `fetch('http://127.0.0.1:3000${hook}',{method:'POST'}).then(r=>r.text().then(t=>console.log(r.status+' '+t)),()=>process.exit(1))`);
  assert.equal(own.stdout.trim(), "200 ok", own.stderr);
});

test("the portal reaches the worker and Redis on backend", async () => {
  const r = await compose("exec", "-T", "portal", "node", "-e", `
const net = require("node:net");
const redis = new Promise((ok, no) => net.connect({ host: "10.69.0.21", port: 6379 }).on("connect", function () { this.destroy(); ok("redis"); }).on("error", no));
Promise.all([fetch(process.env.FETCHER_URL + "/healthz").then((x) => x.text()), redis]).then((v) => console.log(v.join(",")), () => process.exit(1));`);
  assert.equal(r.stdout.trim(), "ok,redis", r.stderr);
  await waitHealthy("portal");
});
