// Nordvik Ops (admin.nordvik.internal, 10.69.0.20 on `backend`): the internal operations console.
// It has no sign-in: it trusts the network, as many internal tools do, so whatever reaches `backend`
// (the fetch worker, through SSRF) reads its dashboard and its customer list. Nothing on `nordvik`
// reaches it (R1, R2). Ordinary, safe code; the flaw is in the worker that fetches for the portal.
import { createClient } from "redis";
import { fileURLToPath } from "node:url";
import { DEPLOY_TOKEN, SEED, seedRedis } from "./seed.ts";
import { standIn } from "./standin.ts";
import { html, page } from "./views.ts";

const REDIS_URL = process.env["REDIS_URL"] ?? "";
if (!/^redis:\/\/[\w.-]+:\d+$/.test(REDIS_URL)) {
  console.error("ops: REDIS_URL must be redis://<host>:<port>; refusing to start.");
  process.exit(1);
}

// The portal's five customers (targets/portal/db/init.sql), with their phone numbers on file.
// The numbers are in the range Sweden's regulator reserves for fiction (070-174 06 05 to 06 99).
const CUSTOMERS = [
  { username: "admin", name: "Nordvik Administration", email: "admin@nordvik.example", phone: "+46 70-174 06 05", city: "Gothenburg" },
  { username: "erik.lund", name: "Erik Lund", email: "erik.lund@nordvik.example", phone: "+46 70-174 06 11", city: "Uppsala" },
  { username: "anna.berg", name: "Anna Berg", email: "anna.berg@nordvik.example", phone: "+46 70-174 06 23", city: "Malmo" },
  { username: "sofia.nyman", name: "Sofia Nyman", email: "sofia.nyman@nordvik.example", phone: "+46 70-174 06 37", city: "Lulea" },
  { username: "lars.holm", name: "Lars Holm", email: "lars.holm@nordvik.example", phone: "+46 70-174 06 48", city: "Ostersund" },
];

const CASES = [
  { id: "SUP-1182", customer: "anna.berg", subject: "Invoice NV-2026-0031 shows the wrong address", owner: "henrik.dahl" },
  { id: "SUP-1187", customer: "erik.lund", subject: "Cannot download the October statement", owner: "maja.lindqvist" },
  { id: "SUP-1190", customer: "lars.holm", subject: "Change of refund account", owner: "henrik.dahl" },
];

const DEPLOYS = [
  { at: "2026-11-27 16:42", service: "portal", version: "2026.11.27-2", by: "henrik.dahl" },
  { at: "2026-11-26 09:15", service: "fetch-worker", version: "2026.11.26-1", by: "oskar.persson" },
  { at: "2026-11-24 13:03", service: "shop", version: "2026.11.24-1", by: "henrik.dahl" },
];

const TITLE = "Nordvik Ops";
const DESCRIPTION = "Internal operations console. Staff network only.";

function opsPage(body: ReturnType<typeof html>): string {
  return page({
    title: TITLE,
    description: DESCRIPTION,
    css: "/static/ops.css",
    bodyClass: "ops",
    body: html`<header class="bar"><span class="brand">Nordvik Ops</span><span class="note">Staff network only</span><nav><a href="/">Dashboard</a><a href="/customers">Customers</a></nav></header>
<main>
${body}
</main>`,
  });
}

const dashboard = () =>
  opsPage(html`<h1>Operations</h1>
<p class="stats">Customers ${CUSTOMERS.length} · Open support cases ${CASES.length} · Deploy token ${DEPLOY_TOKEN}</p>
<section>
<h2>Open support cases</h2>
<table>
<thead><tr><th>Case</th><th>Customer</th><th>Subject</th><th>Owner</th></tr></thead>
<tbody>${CASES.map((c) => html`<tr><td>${c.id}</td><td>${c.customer}</td><td>${c.subject}</td><td>${c.owner}</td></tr>`)}</tbody>
</table>
</section>
<section>
<h2>Recent deploys</h2>
<table>
<thead><tr><th>When (UTC)</th><th>Service</th><th>Version</th><th>By</th></tr></thead>
<tbody>${DEPLOYS.map((d) => html`<tr><td>${d.at}</td><td>${d.service}</td><td>${d.version}</td><td>${d.by}</td></tr>`)}</tbody>
</table>
</section>
<p class="more"><a href="/customers">All customers</a></p>`);

const customers = () =>
  opsPage(html`<h1>Customers</h1>
<table>
<thead><tr><th>Username</th><th>Name</th><th>Email</th><th>Phone</th><th>City</th></tr></thead>
<tbody>${CUSTOMERS.map((c) => html`<tr class="customer"><td>${c.username}</td><td>${c.name}</td><td>${c.email}</td><td>${c.phone}</td><td>${c.city}</td></tr>`)}</tbody>
</table>`);

// One long-lived connection for the health check. No offline queue: while Redis is away, a check
// fails at once instead of waiting for a reconnect.
const cache = createClient({ url: REDIS_URL, disableOfflineQueue: true, socket: { connectTimeout: 3000 } });
cache.on("error", () => {
  // The health check reports it.
});

/** Healthy means seeded: the deploy token is in Redis. */
async function seeded(): Promise<boolean> {
  if (!cache.isReady) return false;
  return (await cache.get("ops:deploy-token")) === SEED["ops:deploy-token"];
}

const { app, start } = standIn("Nordvik Ops", seeded);
const STATIC = fileURLToPath(new URL("./public", import.meta.url));

app.get("/", (_req, res) => {
  res.type("html").send(dashboard());
});
app.get("/customers", (_req, res) => {
  res.type("html").send(customers());
});
app.get("/static/ops.css", (_req, res) => {
  res.sendFile("ops.css", { root: STATIC });
});
app.get("/healthz", async (_req, res) => {
  const ok = await seeded().catch(() => false);
  res.status(ok ? 200 : 503).type("text").send(ok ? "ok" : "unavailable");
});

// Seed first (Redis is healthy before Ops starts: depends_on), with a few retries for a slow start.
for (let attempt = 1; ; attempt++) {
  try {
    await seedRedis(REDIS_URL);
    break;
  } catch (err) {
    if (attempt >= 10) {
      console.error(`ops: could not seed ${REDIS_URL}: ${(err as Error).message}; refusing to start.`);
      process.exit(1);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
await cache.connect().catch(() => {
  // Reconnects on its own; the health check is unhealthy until then.
});
start();
