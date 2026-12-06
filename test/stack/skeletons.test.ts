import { test } from "node:test";
import assert from "node:assert/strict";
import { OPTIONAL_SERVICES } from "../../presenter/src/config.ts";
import { ORIGINS, compose, waitHealthy } from "./helpers.ts";

test("the customer portal landing page renders", async () => {
  const res = await fetch(`${ORIGINS.portal}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Customer portal/);
});

test("the intranet directory lists seeded employees", async () => {
  const res = await fetch(`${ORIGINS.intranet}/`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /Intranet/);
  assert.match(text, /Ingrid Sandberg/);
});

test("both health endpoints answer ok", async () => {
  for (const url of [`${ORIGINS.portal}/healthz`, `${ORIGINS.intranet}/healthz.php`]) {
    const res = await fetch(url);
    assert.equal(res.status, 200, url);
    assert.equal((await res.text()).trim(), "ok", url);
  }
});

test("the presenter reports three systems, the attacker box and the victim browser as running, and the optional services either way", async () => {
  const res = await fetch(`${ORIGINS.presenter}/api/status`);
  const status = (await res.json()) as Record<string, unknown>;
  // The optional services run only under their profiles (a06's converter, R15; a08's five, R11): each is reported, but
  // the core stack's health never depends on them.
  const optional = new Set(OPTIONAL_SERVICES.map((o) => o.name));
  for (const name of optional) assert.equal(typeof status[name], "boolean", `${name}: ${JSON.stringify(status)}`);
  assert.deepEqual(Object.fromEntries(Object.entries(status).filter(([name]) => !optional.has(name))), { shop: true, portal: true, intranet: true, attacker: true, victim: true });
});

test("portal and intranet may only be framed by the presenter, and do not advertise their stack", async () => {
  for (const origin of [ORIGINS.portal, ORIGINS.intranet]) {
    const res = await fetch(`${origin}/`);
    assert.match(res.headers.get("content-security-policy") ?? "", /frame-ancestors http:\/\/127\.0\.0\.1:8080/, origin);
    assert.equal(res.headers.get("x-powered-by"), null, `${origin} x-powered-by`);
  }
});

// The gateway rewrites the Server header and filters methods, so Apache itself is asked from inside its container.
async function apacheDirect(method: string): Promise<{ status: string; headers: string[] }> {
  const code = `$c=stream_context_create(["http"=>["method"=>"${method}","ignore_errors"=>true]]); file_get_contents("http://127.0.0.1:8080/",false,$c); echo json_encode($http_response_header);`;
  const r = await compose("exec", "-T", "intranet", "php", "-r", code);
  assert.equal(r.code, 0, r.stderr);
  const lines = JSON.parse(r.stdout) as string[];
  return { status: lines[0] ?? "", headers: lines.slice(1) };
}

test("the intranet's Apache reports no version or distribution", async () => {
  const { headers } = await apacheDirect("GET");
  const server = headers.find((h) => /^server:/i.test(h)) ?? "";
  assert.match(server, /^Server: Apache$/i, server);
});

test("an intranet TRACE request is refused", async () => {
  const { status } = await apacheDirect("TRACE");
  assert.doesNotMatch(status, / 200 /, status);
});

test("PHP in the intranet does not display errors to visitors", async () => {
  const r = await compose("exec", "-T", "intranet", "php", "-r", "echo ini_get('display_errors');");
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout.trim(), /^(|0|off)$/i);
});

// Over the container's network address (not loopback): the image trusts 127.0.0.1 and the socket, but demands a password from the network, as other containers would.
const psql = (user: string, password: string) =>
  compose("exec", "-T", "-e", `PGPASSWORD=${password}`, "postgres", "psql", "-h", "postgres", "-U", user, "-d", "nordvik", "-c", "select 1");

test("the Postgres superuser rejects the portal password, while the portal role accepts it", async () => {
  const asSuperuser = await psql("postgres", "nordvik-demo-not-secret");
  assert.notEqual(asSuperuser.code, 0, "the portal password must not open the superuser account");
  const asPortal = await psql("portal", "nordvik-demo-not-secret");
  assert.equal(asPortal.code, 0, asPortal.stderr);
});

test("with the shop stopped, the variant page says so and offers the start command", async () => {
  await compose("stop", "shop");
  try {
    const res = await fetch(`${ORIGINS.presenter}/v/sqli-auth-bypass?step=2`);
    const text = await res.text();
    assert.match(text, /The shop isn(&#39;|')t running/);
    assert.match(text, /docker compose up -d shop/);
  } finally {
    await compose("start", "shop");
    await waitHealthy("shop");
  }
});
