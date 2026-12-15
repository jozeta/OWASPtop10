import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);

interface Port { host_ip?: string; target?: number; published?: string }
interface Volume { type?: string; source?: string; target?: string; read_only?: boolean }
interface Service {
  image?: string;
  ports?: Port[];
  read_only?: boolean;
  privileged?: boolean;
  network_mode?: string;
  pid?: string;
  ipc?: string;
  uts?: string;
  devices?: unknown[];
  security_opt?: string[];
  cap_drop?: string[];
  cap_add?: string[];
  labels?: Record<string, string>;
  networks?: Record<string, { ipv4_address?: string } | null> | string[];
  volumes?: Volume[];
  user?: string;
  environment?: Record<string, string | null>;
  healthcheck?: { test?: string[] };
  shm_size?: unknown;
  mem_limit?: unknown;
  sysctls?: Record<string, string | number> | string[];
  pids_limit?: unknown;
  profiles?: string[];
  depends_on?: Record<string, unknown>;
}
interface Net { internal?: boolean; driver_opts?: Record<string, string>; ipam?: { config?: { subnet?: string; ip_range?: string }[] } }
interface Compose { name: string; services: Record<string, Service>; networks: Record<string, Net> }

/** A `user:` whose uid or gid is root (`root`, `0`, `0:0`, `999:0`, `app:root`). */
const ROOTISH = /^(root|0)(:|$)|:(root|0)$/;
test("the root check catches a root uid or a root group", () => {
  for (const u of ["root", "0", "0:0", "999:0", "999:root", "app:0"]) assert.ok(ROOTISH.test(u), u);
  for (const u of ["node", "999:999", "101:101", "33:33", "1000:1000"]) assert.ok(!ROOTISH.test(u), u);
});

// Capabilities a contained target may add back after `cap_drop: [ALL]`. Empty by default.
// Extend an entry only with a comment saying why (e.g. "mysql: CHOWN/SETUID to drop to the mysql user").
const ALLOWED_CAP_ADD: Record<string, string[]> = {
  shop: [],
  mysql: [],
  mongo: [],
  portal: [],
  postgres: [],
  intranet: [],
  victim: [],
  mail: [],
  redis: [],
  ops: [],
  metadata: [],
  partner: [],
  fetcher: [],
  storage: [],
  converter: [],
  vendors: [],
  registry: [],
  builder: [],
  prefs: [],
  agent: [],
  logstore: [],
  llm: [],
  forge: [],
};

// Exact network membership per service.
const MEMBERSHIP: Record<string, string[]> = {
  gateway: ["edge", "front", "nordvik"],
  presenter: ["control", "front", "nordvik"],
  attacker: ["front", "internet", "nordvik"],
  resetter: ["control"],
  // LLM lab: the shop, the portal and the intranet join `ai`, where they reach the model.
  shop: ["ai", "nordvik"],
  mysql: ["nordvik"],
  mongo: ["nordvik"],
  portal: ["ai", "backend", "nordvik"],
  postgres: ["nordvik"],
  // A08 (R14): the intranet also joins `build`, where its Deploy page calls the builder.
  // A09 (R12): and `oplog`, where Network check ships its log to the log store.
  intranet: ["ai", "build", "nordvik", "oplog"],
  victim: ["nordvik"],
  mail: ["nordvik"],
  redis: ["backend"],
  ops: ["backend"],
  metadata: ["imds"],
  partner: ["internet"],
  fetcher: ["backend", "imds", "internet"],
  storage: ["nordvik"],
  converter: ["nordvik"],
  vendors: ["nordvik"],
  // A08 (R14): the registry listens on build; on nordvik it only reaches its uplink, the public npm stand-in.
  registry: ["build", "nordvik"],
  builder: ["build"],
  prefs: ["nordvik"],
  agent: ["nordvik"],
  // A09 (R12): the log store is on oplog only, so nothing on nordvik (the attacker box) reaches it.
  logstore: ["oplog"],
  // LLM lab: the model is on `ai` only, so nothing on nordvik (the attacker box) reaches it.
  llm: ["ai"],
  // CI/CD lab (S-1, P-F9): git on nordvik, archives and the API on build.
  forge: ["build", "nordvik"],
};
const FIXED_IPS: Record<string, Record<string, string>> = {
  gateway: { front: "10.67.0.2" },
  presenter: { front: "10.67.0.10", nordvik: "10.68.0.10", control: "10.66.0.10" },
  attacker: { front: "10.67.0.20", nordvik: "10.68.0.20", internet: "198.51.100.20" },
  resetter: { control: "10.66.0.20" },
  shop: { nordvik: "10.68.0.11", ai: "10.73.0.11" },
  portal: { nordvik: "10.68.0.12", backend: "10.69.0.12", ai: "10.73.0.12" },
  intranet: { nordvik: "10.68.0.13", build: "10.70.0.13", oplog: "10.72.0.13", ai: "10.73.0.13" },
  victim: { nordvik: "10.68.0.14" },
  mail: { nordvik: "10.68.0.15" },
  redis: { backend: "10.69.0.21" },
  ops: { backend: "10.69.0.20" },
  metadata: { imds: "169.254.169.254" },
  partner: { internet: "198.51.100.80" },
  fetcher: { backend: "10.69.0.10", imds: "169.254.169.10", internet: "198.51.100.10" },
  storage: { nordvik: "10.68.0.16" },
  converter: { nordvik: "10.68.0.17" },
  vendors: { nordvik: "10.68.0.18" },
  registry: { nordvik: "10.68.0.19", build: "10.70.0.20" },
  builder: { build: "10.70.0.10" },
  prefs: { nordvik: "10.68.0.21" },
  agent: { nordvik: "10.68.0.22" },
  logstore: { oplog: "10.72.0.10" },
  llm: { ai: "10.73.0.10" },
  forge: { nordvik: "10.68.0.23", build: "10.70.0.23" },
};
// What each gateway port proxies to: the service, its network and its port there (S1).
const UPSTREAMS: Record<string, [service: string, net: string, port: number]> = {
  "8080": ["presenter", "front", 8080],
  "8081": ["shop", "nordvik", 3000],
  "8082": ["portal", "nordvik", 3000],
  "8083": ["intranet", "nordvik", 8080],
  "8090": ["attacker", "front", 7681],
  "8091": ["attacker", "nordvik", 8000],
  // D1 (owner-approved): Fjordpost Mail, for the presenter's browser only (the Victim pane's mailbox).
  "8092": ["mail", "nordvik", 8025],
};
const TARGET_PORTS = ["8081", "8082", "8083"];
const SUBNETS: Record<string, string> = {
  control: "10.66.0.0/24",
  front: "10.67.0.0/24",
  nordvik: "10.68.0.0/24",
  backend: "10.69.0.0/24",
  imds: "169.254.169.0/24",
  internet: "198.51.100.0/24",
  build: "10.70.0.0/24",
  // A09 (R12); 10.71.0.0/24 stays reserved for log4shell.
  oplog: "10.72.0.0/24",
  // LLM lab: the model's network.
  ai: "10.73.0.0/24",
};
// The A10 networks (R2): the fetch worker's world, off nordvik, front, control and edge.
const A10_NETWORKS = ["backend", "imds", "internet"];
// The stand-ins' and the worker's limits (A10 R4, A05 R20): [mem_limit, pids_limit].
const NEW_LIMITS: Record<string, [mem: string, pids: number]> = {
  fetcher: ["256m", 64],
  ops: ["128m", 32],
  redis: ["64m", 32],
  metadata: ["96m", 32],
  partner: ["96m", 32],
  storage: ["96m", 32],
  converter: ["192m", 32],
  vendors: ["96m", 32],
  registry: ["256m", 64],
  builder: ["384m", 128],
  prefs: ["128m", 32],
  agent: ["128m", 32],
  logstore: ["64m", 32],
  llm: ["2g", 64],
  forge: ["192m", 64],
};
/** "64m" as `compose config` prints a mem_limit: bytes, as a string. */
const bytes = (size: string): string => String(Number(size.slice(0, -1)) * 1024 ** { k: 1, m: 2, g: 3 }[size.slice(-1) as "k" | "m" | "g"]);

// Services behind a Compose profile (A06 R15), by name → their one profile. Every rule below holds for them too:
// the config is read with every profile on.
const PROFILED: Record<string, string> = { converter: "a06", vendors: "a08", registry: "a08", builder: "a08", prefs: "a08", agent: "a08", logstore: "a09", llm: "ai", forge: "cicd" };
const PROFILE_ARGS = [...new Set(Object.values(PROFILED))].flatMap((p) => ["--profile", p]);
// The A08 services not in docker-compose.yml yet: absent, they pass. The task that adds one (Tasks 6–9) removes its
// name here, which makes every rule below strict for it; a name still listed once its service exists fails.
const NOT_YET: ReadonlySet<string> = new Set<string>();

// Minimal environment so `compose config` never depends on the developer's shell.
const env = { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "" };
const { stdout } = await run("docker", ["compose", ...PROFILE_ARGS, "config", "--format", "json"], { env, maxBuffer: 10_000_000 });
const compose = JSON.parse(stdout) as Compose;
// The core stack, as a plain `docker compose up` starts it: no profile.
const plain = JSON.parse((await run("docker", ["compose", "config", "--format", "json"], { env, maxBuffer: 10_000_000 })).stdout) as Compose;
// Compose leaves a network that no service uses out of `config` (imds and internet until the services
// that join them land). A probe service on every network in SUBNETS, added from stdin only for this
// read, makes Compose print each one's normalized definition, so the network rules hold from the start.
const probe = `services:\n  containment-probe:\n    image: scratch\n    networks: [${Object.keys(SUBNETS).join(", ")}]\n`;
// The same files `docker compose config` above reads by default: the override file too, when there is one.
const root = new URL("../../", import.meta.url);
const composeFiles = ["docker-compose.yml", "docker-compose.override.yml"].filter((f, i) => i === 0 || existsSync(new URL(f, root)));
const declared = (
  JSON.parse(execFileSync("docker", ["compose", ...composeFiles.flatMap((f) => ["-f", f]), "-f", "-", ...PROFILE_ARGS, "config", "--format", "json"], {
    env,
    cwd: root,
    input: probe,
    maxBuffer: 10_000_000,
  }).toString()) as Compose
).networks;
const nginx = readFileSync(new URL("../../gateway/nginx.conf", import.meta.url), "utf8");
const serverBlock = (port: string) => nginx.split(/\n\s*server\s*\{/).find((b) => new RegExp(`listen ${port};`).test(b));

const svc = (name: string): Service => {
  const s = compose.services[name];
  assert.ok(s, `service ${name} exists`);
  return s;
};
const netNames = (s: Service): string[] => (Array.isArray(s.networks) ? [...s.networks] : Object.keys(s.networks ?? { default: null })).sort();
const netEntry = (s: Service, net: string) => (Array.isArray(s.networks) ? null : (s.networks ?? {})[net]);
const caps = (list: string[] | undefined) => (list ?? []).map((c) => c.replace(/^CAP_/i, "").toUpperCase());
const entries = Object.entries(compose.services);
const esc = (ip: string) => ip.replaceAll(".", "\\.");

test("exactly the expected services exist", () => {
  assert.deepEqual(Object.keys(compose.services).sort(), Object.keys(MEMBERSHIP).sort());
});

test("only the services in PROFILED carry a Compose profile, each exactly its own", () => {
  for (const name of Object.keys(PROFILED)) {
    if (NOT_YET.has(name)) assert.equal(compose.services[name], undefined, `${name} exists now: remove it from NOT_YET`);
    else assert.ok(compose.services[name], `profiled service ${name} exists`);
  }
  for (const [name, s] of entries) {
    const expected = PROFILED[name];
    if (expected === undefined) assert.ok(!s.profiles?.length, `${name} is core, yet has profiles ${s.profiles}`);
    else assert.deepEqual(s.profiles, [expected], `${name}'s profiles`);
  }
});

test("the plain config (no profile) is every core service and none of the profiled ones", () => {
  const core = Object.keys(compose.services).filter((n) => PROFILED[n] === undefined).sort();
  assert.deepEqual(Object.keys(plain.services).sort(), core);
  assert.ok(core.length >= 18, `the core stack has ${core.length} services`);
});

test("no core service depends_on a profiled one, so a plain up never starts or waits for it", () => {
  for (const [name, s] of Object.entries(plain.services)) {
    for (const dep of Object.keys(s.depends_on ?? {})) {
      assert.ok(PROFILED[dep] === undefined, `${name} depends on the profiled ${dep}`);
      assert.ok(plain.services[dep], `${name} depends on ${dep}, which the plain config lacks`);
    }
  }
});

test("only the gateway publishes ports, and only on 127.0.0.1", () => {
  for (const [name, s] of entries) {
    if (!s.ports?.length) continue;
    assert.equal(name, "gateway", `${name} must not publish ports`);
    for (const p of s.ports) assert.equal(p.host_ip, "127.0.0.1", `gateway port ${p.published} bound to ${p.host_ip}`);
  }
  assert.ok(svc("gateway").ports?.length, "gateway publishes ports");
});

test("the gateway publishes exactly the proxied ports, each on 127.0.0.1 at its own number", () => {
  const published = (svc("gateway").ports ?? []).map((p) => `${p.host_ip}:${p.published}:${p.target}`).sort();
  assert.deepEqual(published, Object.keys(UPSTREAMS).map((port) => `127.0.0.1:${port}:${port}`).sort());
  assert.equal(published.length, 7, "seven published ports: the presenter, three targets, the terminal, the collector and the mail");
});

test("MAIL_PORT defaults to 8092, and the presenter and the mail service are told the mail's public origin", () => {
  const compose = readFileSync(new URL("../../docker-compose.yml", import.meta.url), "utf8");
  assert.match(compose, /- "127\.0\.0\.1:\$\{MAIL_PORT:-8092\}:8092"/);
  assert.equal(svc("presenter").environment?.["MAIL_PORT"], "8092");
  const m = svc("mail").environment ?? {};
  assert.equal(m["PRESENTER_ORIGIN"], "http://127.0.0.1:8080");
  assert.equal(m["MAIL_PUBLIC_ORIGIN"], "http://127.0.0.1:8092");
});

test("nginx 8092 (Fjordpost Mail): the Host check, Sec-Fetch-Site, no nordvik or control sources, framed by the presenter only, one literal upstream", () => {
  const block = (serverBlock("8092") ?? "").replace(/#.*$/gm, "");
  assert.ok(block, "a server block for 8092");
  assert.match(block, /\$http_host !~ \^127\\\.0\\\.0\\\.1:\[0-9\]\+\$/, "checks Host");
  assert.match(block, /if \(\$http_sec_fetch_site = "cross-site"\) \{ return 403; \}/, "refuses cross-site");
  assert.match(block, /deny 10\.68\.0\.0\/24;/, "denies nordvik");
  assert.match(block, /deny 10\.66\.0\.0\/24;/, "denies control");
  assert.match(block, /add_header Content-Security-Policy "frame-ancestors \$presenter_origin" always;/, "presenter-only framing, on every status");
  assert.equal((block.match(/add_header/g) ?? []).length, 1, "no other header, and no location of its own overrides it");
  const locations = [...block.matchAll(/location\s+([^{]+?)\s*\{([^}]*)\}/g)].map((x) => ({ match: x[1]!, body: x[2]!.trim() }));
  assert.deepEqual(locations, [{ match: "/", body: "proxy_pass http://10.68.0.15:8025;" }], "one location, the mail upstream");
  assert.equal(`http://${FIXED_IPS["mail"]!["nordvik"]}:8025`, "http://10.68.0.15:8025", "the upstream is mail's Compose address");
  assert.equal((nginx.match(/10\.68\.0\.15/g) ?? []).length, 1, "no other server block reaches the mail catcher");
});

test("every network a non-gateway service uses is internal (including default)", () => {
  for (const [name, s] of entries) {
    if (name === "gateway") continue;
    for (const n of netNames(s)) assert.equal(compose.networks[n]?.internal, true, `${name} is on non-internal network ${n}`);
  }
  for (const [n, subnet] of Object.entries(SUBNETS)) {
    assert.equal(declared[n]?.internal, true, `${n} internal`);
    assert.equal(declared[n]?.ipam?.config?.[0]?.subnet, subnet, `${n} subnet`);
  }
});

test("internal networks give the host no address on their bridge, so containers can't connect to the host", () => {
  for (const n of Object.keys(SUBNETS)) {
    assert.equal(declared[n]?.driver_opts?.["com.docker.network.bridge.inhibit_ipv4"], "true", `${n} inhibit_ipv4`);
  }
  // Every declared network but edge (the gateway's way out to the host's published ports) is one of them.
  assert.deepEqual(Object.keys(declared).filter((n) => n !== "edge").sort(), Object.keys(SUBNETS).sort(), "no other networks");
});

test("nginx refuses cross-site requests on 8080, 8090 and 8091, and only the presenter may frame the terminal", () => {
  // 8090, 8091 and the target ports refuse every cross-site request; 8080 refuses all but a top-level
  // navigation to a document (CR8), through the $presenter_cross_site map.
  for (const port of ["8090", "8091", ...TARGET_PORTS]) {
    assert.match(serverBlock(port) ?? "", /if \(\$http_sec_fetch_site = "cross-site"\) \{ return 403; \}/, `${port} Sec-Fetch-Site`);
  }
  assert.match(serverBlock("8080") ?? "", /if \(\$presenter_cross_site\) \{ return 403; \}/, "8080 Sec-Fetch-Site");
  assert.match(
    nginx,
    /map "\$http_sec_fetch_site:\$http_sec_fetch_mode:\$http_sec_fetch_dest" \$presenter_cross_site \{\s*default 0;\s*"~\^cross-site:" 1;\s*"cross-site:navigate:document" 0;\s*\}/,
    "the 8080 exception is exactly a cross-site navigate to a document",
  );
  assert.match(serverBlock("8090") ?? "", /add_header Content-Security-Policy "frame-ancestors \$presenter_origin" always;/);
  // Nothing may frame the collector's loot page, not even the presenter (it is not in its frame-src):
  // 'none' is the 8091 server's default, for every path but the attacker pages below.
  const collector = (serverBlock("8091") ?? "").replace(/#.*$/gm, "");
  const [collectorServer = ""] = collector.split(/\n\s*location\b/);
  assert.match(collectorServer, /add_header Content-Security-Policy "frame-ancestors 'none'" always;/, "8091 server-level 'none'");
  // The one exception (R3): the attacker pages under /csrf/ and /phish/, framable by the presenter only
  // (the lessons open them in the Victim pane). nginx doesn't inherit add_header into a location that
  // has its own, so this replaces 'none' there and nowhere else.
  const locations = [...collector.matchAll(/location\s+([^{]+?)\s*\{([^}]*)\}/g)].map((m) => ({ match: m[1]!, body: m[2]! }));
  assert.deepEqual(locations.map((l) => l.match).sort(), ["/", "~ ^/(csrf|phish)/", "~ ^/loot/oob/(vulnerable|naive|fixed)$"], "8091 has exactly the default, the attacker-pages and the callbacks location");
  const pagesLoc = locations.find((l) => l.match === "~ ^/(csrf|phish)/")!;
  assert.match(pagesLoc.body, /^\s*add_header Content-Security-Policy "frame-ancestors \$presenter_origin" always;\s*proxy_pass http:\/\/10\.68\.0\.20:8000;\s*$/, "attacker pages: presenter-only framing, the collector upstream, nothing else");
  const rootLoc = locations.find((l) => l.match === "/")!;
  assert.doesNotMatch(rootLoc.body, /add_header/, "8091 location / inherits the server's 'none'");
  // D2: the second exception, the out-of-band callbacks page of one mode, anchored at both ends, right after
  // the first, byte for byte: nothing else under /loot/, no trailing slash, no further path.
  const oob = 'location ~ ^/loot/oob/(vulnerable|naive|fixed)$ { add_header Content-Security-Policy "frame-ancestors $presenter_origin" always; proxy_pass http://10.68.0.20:8000; }';
  assert.equal(nginx.split(oob).length - 1, 1, "the callbacks location, exactly once in nginx.conf");
  assert.ok(collector.includes(oob), "the callbacks location is in the 8091 block");
  assert.ok(collector.indexOf(oob) > collector.indexOf("location ~ ^/(csrf|phish)/"), "after the A01 exception");
  assert.equal((collector.match(/frame-ancestors \$presenter_origin/g) ?? []).length, 2, "the presenter exceptions appear twice on 8091: the attacker pages and the callbacks page");
  assert.equal((nginx.match(/location ~ \^\/\(csrf\|phish\)\//g) ?? []).length, 1, "exactly one attacker-pages location in nginx.conf");
  for (const m of collector.matchAll(/proxy_pass\s+([^;]+);/g)) assert.equal(m[1], "http://10.68.0.20:8000", "every 8091 proxy_pass is the collector");
  assert.match(nginx, /include \/tmp\/presenter-origin\.conf;/);
  const template = readFileSync(new URL("../../gateway/templates/presenter-origin.conf.template", import.meta.url), "utf8");
  assert.match(template, /\$presenter_origin \{\s*default "http:\/\/127\.0\.0\.1:\$\{PRESENTER_PORT\}";/);
  const g = svc("gateway");
  assert.equal(g.environment?.["NGINX_ENVSUBST_OUTPUT_DIR"], "/tmp");
  assert.equal(g.environment?.["PRESENTER_PORT"], "8080");
  assert.ok(g.volumes?.some((v) => v.source?.endsWith("/gateway/templates")), "templates mounted");
});

test("the resetter's healthcheck proves it can use the Docker socket, and CI passes the socket's group", () => {
  const check = (svc("resetter").healthcheck?.test ?? []).join(" ");
  assert.match(check, /socketPath:'\/var\/run\/docker\.sock',path:'\/_ping'/);
  const stack = readFileSync(new URL("../../.github/workflows/stack.yml", import.meta.url), "utf8");
  assert.match(stack, /DOCKER_SOCKET_GID=\$\(stat -c %g \/var\/run\/docker\.sock\) docker compose --profile a06 --profile a08 --profile a09 --profile ai --profile cicd up -d --build --wait/);
  // R15, R11: CI runs the profiled services too (the LLM lab's ai and the CI/CD lab's cicd included, P-F16), logs them,
  // and stops them (a plain `down` leaves a profiled container running).
  assert.match(stack, /run: docker compose --profile a06 --profile a08 --profile a09 --profile ai --profile cicd logs --no-color/);
  assert.match(stack, /run: docker compose --profile a06 --profile a08 --profile a09 --profile ai --profile cicd down/);
  assert.doesNotMatch(stack, /docker compose (up|down|logs)\b/, "every compose call names the profiles");
  assert.doesNotMatch(stack, /--profile (a0[689]|ai) (up|down|logs)\b/, "every compose call names the a08, a09, ai and cicd profiles too");
});

test("each service has exactly its expected networks", () => {
  for (const [name, expected] of Object.entries(MEMBERSHIP)) assert.deepEqual(netNames(svc(name)), expected, `${name} networks`);
});

test("fixed addresses", () => {
  for (const [name, nets] of Object.entries(FIXED_IPS)) {
    for (const [net, ip] of Object.entries(nets)) assert.equal(netEntry(svc(name), net)?.ipv4_address, ip, `${name} on ${net}`);
  }
});

test("nginx proxies only to literal lab addresses, each the upstream's fixed compose IP, and resolves no names (S1)", () => {
  // Every proxy_pass, also one written on a single-line location (8091's callbacks location); comments are left out.
  const targets = [...nginx.replace(/#.*$/gm, "").matchAll(/(?:^|[{;])\s*proxy_pass\s+([^;]+);/gm)].map((m) => m[1]!);
  // One proxy_pass per server block, except 8091's second and third (its attacker-pages and callbacks locations, same upstream).
  assert.equal(targets.length, Object.keys(UPSTREAMS).length + 2, "one proxy_pass per server block, three on 8091");
  for (const port of Object.keys(UPSTREAMS)) {
    const count = (serverBlock(port)?.match(/proxy_pass\s/g) ?? []).length;
    assert.equal(count, port === "8091" ? 3 : 1, `${port} proxy_pass count`);
  }
  for (const t of targets) assert.match(t, /^http:\/\/10\.6[678]\.0\.\d{1,3}:\d+$/, `proxy_pass ${t} is a literal 10.6x address`);
  for (const [port, [service, net, upPort]] of Object.entries(UPSTREAMS)) {
    const ip = netEntry(svc(service), net)?.ipv4_address;
    assert.equal(ip, FIXED_IPS[service]?.[net], `${service} has its fixed ${net} address`);
    assert.match(serverBlock(port) ?? "", new RegExp(`proxy_pass http://${esc(ip!)}:${upPort};`), `${port} proxies to ${service}`);
  }
  assert.doesNotMatch(nginx, /^\s*resolver\b/m, "no resolver: nothing is looked up");
  // Dynamic addresses on nordvik (the databases, gateway, attacker) never take a fixed one.
  assert.equal(compose.networks["nordvik"]?.ipam?.config?.[0]?.ip_range, "10.68.0.128/25", "nordvik ip_range");
});

const PINNED_IMAGE = /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/;

/**
 * A Dockerfile's FROM images that are not pinned by digest, walking the FROM lines in order: a FROM that names a
 * build stage declared on an earlier line (`FROM toolchain AS im-old`) is that stage's image and is skipped; any other
 * name, the line's own stage name included (`FROM node AS node`), must be pinned.
 */
function unpinnedFroms(file: string): { froms: number; unpinned: string[] } {
  const stages = new Set<string>();
  const unpinned: string[] = [];
  let froms = 0;
  for (const m of file.matchAll(/^FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/gim)) {
    froms++;
    const image = m[1]!;
    if (!stages.has(image.toLowerCase()) && !PINNED_IMAGE.test(image)) unpinned.push(image);
    if (m[2]) stages.add(m[2].toLowerCase());
  }
  return { froms, unpinned };
}

test("the pin check skips only a stage declared on an earlier line", () => {
  const pin = `node:24-slim@sha256:${"a".repeat(64)}`;
  assert.deepEqual(unpinnedFroms("FROM node AS node\n").unpinned, ["node"]);
  assert.deepEqual(unpinnedFroms(`FROM ${pin} AS build\nFROM build\n`), { froms: 2, unpinned: [] });
  assert.deepEqual(unpinnedFroms(`FROM later\nFROM ${pin} AS later\n`).unpinned, ["later"], "a stage named only after its use");
  assert.deepEqual(unpinnedFroms("FROM --platform=linux/amd64 node:24\n").unpinned, ["node:24"], "a flag does not hide the image");
});

test("every base image is pinned by digest (S4)", () => {
  for (const [name, s] of entries) if (s.image) assert.match(s.image, PINNED_IMAGE, `${name} image ${s.image}`);
  const root = new URL("../../", import.meta.url);
  for (const dir of ["presenter", "resetter", "attacker", "targets/shop", "targets/portal", "targets/intranet", "targets/services", "targets/fetcher", "targets/converter", "targets/prefs", "targets/registry", "targets/builder", "targets/agent", "targets/llm", "targets/forge", "victim", "mail"]) {
    const file = readFileSync(new URL(`${dir}/Dockerfile`, root), "utf8");
    const { froms, unpinned } = unpinnedFroms(file);
    assert.ok(froms > 0, `${dir} has a FROM`);
    assert.deepEqual(unpinned, [], `${dir}/Dockerfile FROMs not pinned by digest`);
    // A COPY --from names a stage declared by a FROM above it (pinned there, and seen by Dependabot), never an image.
    const stages = [...file.matchAll(/^FROM\s+(?:--\S+\s+)*\S+\s+AS\s+(\S+)/gim)].map((m) => m[1]!.toLowerCase());
    for (const m of file.matchAll(/^COPY\s+(?:--\S+\s+)*--from=(\S+)/gim)) {
      assert.ok(stages.includes(m[1]!.toLowerCase()), `${dir}/Dockerfile: COPY --from=${m[1]} is not a declared stage`);
    }
  }
});

test("the attacker takes node and npm from a pinned node stage, and only them (A08, R12)", () => {
  const file = readFileSync(new URL("../../attacker/Dockerfile", import.meta.url), "utf8");
  assert.match(file, /^FROM node:24-slim@sha256:[0-9a-f]{64} AS node$/m);
  const copies = [...file.matchAll(/^COPY --from=node (\S+) (\S+)$/gm)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(copies, [
    "/usr/local/bin/node /usr/local/bin/node",
    "/usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm",
  ]);
  assert.match(file, /ln -s \.\.\/lib\/node_modules\/npm\/bin\/npm-cli\.js \/usr\/local\/bin\/npm/);
  assert.match(file, /ln -s \.\.\/lib\/node_modules\/npm\/bin\/npx-cli\.js \/usr\/local\/bin\/npx/);
});

test("the target ports check the Host header, like 8080 and 8090 (CR2)", () => {
  for (const port of TARGET_PORTS) {
    assert.match(serverBlock(port) ?? "", /\$http_host !~ \^127\\\.0\\\.0\\\.1:\[0-9\]\+\$/, `${port} checks Host`);
  }
});

test("nginx 8080, 8090 and 8091 blocks deny target/control sources and check the Host header", () => {
  for (const port of ["8080", "8090", "8091"]) {
    const block = serverBlock(port);
    assert.ok(block, `server block for ${port}`);
    assert.match(block, /deny 10\.68\.0\.0\/24;/, `${port} denies nordvik`);
    assert.match(block, /deny 10\.66\.0\.0\/24;/, `${port} denies control`);
    assert.match(block, /\$http_host !~ \^127\\\.0\\\.0\\\.1:\[0-9\]\+\$/, `${port} checks Host`);
  }
  assert.match(serverBlock("8090") ?? "", /\$http_origin/, "8090 checks Origin");
  assert.doesNotMatch(nginx, /8079/, "the internal trace port is never proxied");
});

test("only the presenter's port takes a body over nginx's 1 MiB default: 2m, for a still (POST /api/snapshot, at most 1536 KiB)", () => {
  assert.equal((nginx.match(/client_max_body_size/g) ?? []).length, 1, "exactly one client_max_body_size in nginx.conf");
  assert.match(serverBlock("8080") ?? "", /\n {4}client_max_body_size 2m;\n/, "8080 takes 2m");
  const app = readFileSync(new URL("../../presenter/src/app.ts", import.meta.url), "utf8");
  assert.match(app, /const SNAPSHOT_BODY_LIMIT = "1536kb";/, "the presenter's own limit stays under the gateway's");
});

test("no service escapes its sandbox: no host/shared namespaces, privileged mode or devices", () => {
  for (const [name, s] of entries) {
    assert.notEqual(s.privileged, true, `${name} privileged`);
    assert.equal(s.network_mode, undefined, `${name} network_mode`);
    for (const key of ["pid", "ipc", "uts"] as const) assert.equal(s[key], undefined, `${name} ${key}=${s[key]}`);
    assert.ok(!s.devices?.length, `${name} devices`);
  }
});

test("every resettable service is on nordvik or the A10 networks only, never on front, control or edge", () => {
  const resettable = entries.filter(([, s]) => s.labels?.["nordvik.resettable"] === "true").map(([n]) => n);
  assert.deepEqual(resettable.sort(), Object.keys(ALLOWED_CAP_ADD).sort(), "the resettable set is the target set");
  for (const name of resettable) {
    const nets = netNames(svc(name));
    assert.ok(nets.length > 0, `${name} has a network`);
    for (const n of nets) assert.ok(n === "nordvik" || n === "build" || n === "oplog" || n === "ai" || A10_NETWORKS.includes(n), `${name} is on ${n}`);
  }
});

/** The services on a network, by name. */
const membersOf = (net: string): string[] => entries.filter(([, s]) => netNames(s).includes(net)).map(([n]) => n).sort();
const subsetOf = (actual: string[], allowed: string[], what: string) => {
  for (const name of actual) assert.ok(allowed.includes(name), `${name} is on ${what}`);
};

test("the new internal networks give the host no address and have their subnets", () => {
  for (const n of A10_NETWORKS) {
    const net = declared[n];
    assert.ok(net, `network ${n} is declared`);
    assert.equal(net.internal, true, `${n} internal`);
    assert.equal(net.driver_opts?.["com.docker.network.bridge.inhibit_ipv4"], "true", `${n} inhibit_ipv4`);
    assert.deepEqual(net.ipam?.config?.map((c) => c.subnet), [SUBNETS[n]], `${n} has exactly its subnet`);
  }
});

// Membership of the A10 networks, written against the final topology (R2). A service that doesn't
// exist yet passes as absent; the task that adds it makes its line strict.
test("only the fetcher is on imds (with the metadata service it reaches there)", () => {
  const members = membersOf("imds");
  subsetOf(members, ["fetcher", "metadata"], "imds");
  for (const name of ["fetcher", "metadata"]) assert.ok(members.includes(name), `${name} is on imds`);
});

test("backend members are exactly fetcher, portal, ops and redis", () => {
  const members = membersOf("backend");
  subsetOf(members, ["fetcher", "portal", "ops", "redis"], "backend");
  for (const name of ["fetcher", "portal", "ops", "redis"]) assert.ok(members.includes(name), `${name} is on backend`);
});

test("internet members are at most the fetcher, the attacker and the partner sites", () => {
  const members = membersOf("internet");
  subsetOf(members, ["fetcher", "attacker", "partner"], "internet");
  for (const name of ["fetcher", "attacker", "partner"]) assert.ok(members.includes(name), `${name} is on internet`);
});

test("every member of backend, imds and internet has a fixed address there (no ip_range: nothing is dynamic)", () => {
  // The A10 networks have no ip_range, so a member without ipv4_address could take any address,
  // a fixed one included (the metadata service's 169.254.169.254, say). Every member is pinned instead.
  for (const n of A10_NETWORKS) {
    assert.equal(declared[n]?.ipam?.config?.[0]?.ip_range, undefined, `${n} has no dynamic range`);
    for (const name of membersOf(n)) {
      const ip = netEntry(svc(name), n)?.ipv4_address;
      assert.ok(ip, `${name} has a fixed address on ${n}`);
      assert.equal(ip, FIXED_IPS[name]?.[n], `${name} on ${n} is at its planned address`);
    }
  }
});

// A08's build network (R14, F9): the builder runs a package's install scripts there, so it reaches only the registry,
// the intranet and (the CI/CD lab, S-1) the forge's archives. Written against the final topology: a member that doesn't
// exist yet passes as absent.
const BUILD_MEMBERS = ["builder", "forge", "intranet", "registry"];

test("build is internal, gives the host no address, has exactly 10.70.0.0/24 and no dynamic range", () => {
  const net = declared["build"];
  assert.ok(net, "network build is declared");
  assert.equal(net.internal, true, "build internal");
  assert.equal(net.driver_opts?.["com.docker.network.bridge.inhibit_ipv4"], "true", "build inhibit_ipv4");
  assert.deepEqual(net.ipam?.config?.map((c) => c.subnet), ["10.70.0.0/24"]);
  assert.equal(net.ipam?.config?.[0]?.ip_range, undefined, "no ip_range: every member is pinned");
});

test("build's members are at most the builder, the forge, the intranet and the registry, each at its fixed address", () => {
  const members = membersOf("build");
  subsetOf(members, BUILD_MEMBERS, "build");
  assert.ok(members.includes("intranet"), "the intranet is on build");
  for (const name of BUILD_MEMBERS) if (!NOT_YET.has(name)) assert.ok(members.includes(name), `${name} is on build`);
  for (const name of members) assert.equal(netEntry(svc(name), "build")?.ipv4_address, FIXED_IPS[name]?.["build"], `${name} on build is at its planned address`);
  assert.equal(FIXED_IPS["intranet"]?.["build"], "10.70.0.13");
});

test("the intranet is on nordvik, build, oplog and ai, with IPv4 forwarding off", () => {
  const i = svc("intranet");
  assert.deepEqual(netNames(i), ["ai", "build", "nordvik", "oplog"]);
  assert.equal(netEntry(i, "nordvik")?.ipv4_address, "10.68.0.13");
  const value = Array.isArray(i.sysctls) ? i.sysctls.find((x) => x.startsWith("net.ipv4.ip_forward="))?.split("=")[1] : i.sysctls?.["net.ipv4.ip_forward"];
  assert.equal(String(value), "0", "the intranet never routes between nordvik, build, oplog and ai");
});

// A09's oplog network (R12): the log store's own network. Its members are exactly the log store and the intranet, both
// at fixed addresses; nothing on nordvik (the attacker box above all) is on it, so the store is out of the attacker's
// reach even after code execution elsewhere, and the intranet (which runs the attacker's command in this lesson) reaches
// it only through the store's append-only API.
test("oplog is internal, gives the host no address, has exactly 10.72.0.0/24 and no dynamic range", () => {
  const net = declared["oplog"];
  assert.ok(net, "network oplog is declared");
  assert.equal(net.internal, true, "oplog internal");
  assert.equal(net.driver_opts?.["com.docker.network.bridge.inhibit_ipv4"], "true", "oplog inhibit_ipv4");
  assert.deepEqual(net.ipam?.config?.map((c) => c.subnet), ["10.72.0.0/24"]);
  assert.equal(net.ipam?.config?.[0]?.ip_range, undefined, "no ip_range: every member is pinned");
});

test("oplog's members are exactly the log store and the intranet, each at its fixed address; the plain config keeps the intranet on it", () => {
  assert.deepEqual(membersOf("oplog"), ["intranet", "logstore"]);
  assert.equal(netEntry(svc("intranet"), "oplog")?.ipv4_address, "10.72.0.13");
  assert.equal(netEntry(svc("logstore"), "oplog")?.ipv4_address, "10.72.0.10");
  // The intranet's join is unconditional, like its build join: a plain `up` makes the network, without the store.
  const plainIntranet = plain.services["intranet"]!;
  assert.deepEqual(netNames(plainIntranet), ["ai", "build", "nordvik", "oplog"]);
  assert.ok(!Object.values(plain.services).some((s) => netNames(s).includes("oplog") && s !== plainIntranet), "only the intranet is on oplog without the a09 profile");
});

test("the log store is locked, resettable, node, 64m/32, oplog only at 10.72.0.10, no ports or volumes, LISTEN and LOGSTORE_CLIENTS, a healthcheck, and the intranet ships to it without depending on it", () => {
  const s = svc("logstore") as Service & { tmpfs?: string[]; command?: string[]; build?: { dockerfile?: string } };
  assert.deepEqual(s.profiles, ["a09"]);
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(s.user, "node");
  assert.equal(String(s.mem_limit), bytes("64m"), "mem_limit 64m");
  assert.equal(s.pids_limit, 32, "pids_limit 32");
  assert.ok(!s.ports?.length, "the log store publishes nothing");
  assert.ok(!s.volumes?.length, "the log store mounts nothing");
  assert.ok((s.tmpfs ?? []).includes("/tmp:mode=1777"), `a /tmp tmpfs: ${s.tmpfs?.join(" ")}`);
  assert.deepEqual(netNames(s), ["oplog"], "oplog only, never nordvik");
  assert.ok(s.build?.dockerfile?.endsWith("targets/services/Dockerfile") ?? false, `builds targets/services/Dockerfile: ${s.build?.dockerfile}`);
  assert.deepEqual(s.command, ["node", "targets/services/src/logstore.ts"]);
  assert.deepEqual(s.environment, { LISTEN: "10.72.0.10:4500", LOGSTORE_CLIENTS: FIXED_IPS["intranet"]!["oplog"] }, "nothing else in its environment");
  assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/127\.0\.0\.1:4500\/healthz/, "a healthcheck on its loopback listener");
  const intranet = svc("intranet") as Service & { depends_on?: Record<string, unknown> };
  assert.equal(intranet.environment?.["LOGSTORE_URL"], "http://10.72.0.10:4500");
  assert.equal(intranet.depends_on?.["logstore"], undefined, "the intranet does not wait for the log store");
  assert.doesNotMatch(nginx, /10\.72\./, "the gateway proxies nothing to oplog");
  for (const name of ["attacker", "presenter", "gateway", "resetter", "victim", "shop", "portal", "builder", "registry", "fetcher", "forge"]) assert.ok(!netNames(svc(name)).includes("oplog"), `${name} on oplog`);
});

// The LLM lab's ai network: the model's own network. Its members are exactly the model and the three targets that call
// it, each at a fixed address. llama.cpp's server has no API key and allows every origin, so nothing on nordvik (the
// attacker box above all), front or control may reach it: the targets' pages are the only way in.
test("ai is internal, gives the host no address, has exactly 10.73.0.0/24 and no dynamic range", () => {
  const net = declared["ai"];
  assert.ok(net, "network ai is declared");
  assert.equal(net.internal, true, "ai internal");
  assert.equal(net.driver_opts?.["com.docker.network.bridge.inhibit_ipv4"], "true", "ai inhibit_ipv4");
  assert.deepEqual(net.ipam?.config?.map((c) => c.subnet), ["10.73.0.0/24"]);
  assert.equal(net.ipam?.config?.[0]?.ip_range, undefined, "no ip_range: every member is pinned");
});

test("ai's members are exactly the model, the shop, the portal and the intranet, each at its fixed address; the plain config keeps the targets on it", () => {
  assert.deepEqual(membersOf("ai"), ["intranet", "llm", "portal", "shop"]);
  for (const [name, ip] of Object.entries({ llm: "10.73.0.10", shop: "10.73.0.11", portal: "10.73.0.12", intranet: "10.73.0.13" })) {
    assert.equal(netEntry(svc(name), "ai")?.ipv4_address, ip, `${name} on ai`);
  }
  // The targets' join is unconditional: a plain `up` makes the network, without the model.
  const onAi = Object.entries(plain.services).filter(([, s]) => netNames(s).includes("ai")).map(([n]) => n).sort();
  assert.deepEqual(onAi, ["intranet", "portal", "shop"]);
  for (const name of ["attacker", "presenter", "gateway", "resetter", "victim", "mail", "fetcher", "builder", "registry", "logstore", "vendors", "prefs", "agent", "converter", "storage", "forge"]) {
    assert.ok(!netNames(svc(name)).includes("ai"), `${name} on ai`);
  }
  assert.doesNotMatch(nginx, /10\.73\./, "the gateway proxies nothing to ai");
});

test("the shop, the portal and the intranet reach the model at LLM_URL, and no service waits for it", () => {
  for (const name of ["shop", "portal", "intranet"]) assert.equal(svc(name).environment?.["LLM_URL"], "http://10.73.0.10:8080", name);
  for (const [name, s] of entries) assert.equal(s.depends_on?.["llm"], undefined, `${name} depends on llm`);
  const shop = svc("shop");
  const value = Array.isArray(shop.sysctls) ? shop.sysctls.find((x) => x.startsWith("net.ipv4.ip_forward="))?.split("=")[1] : shop.sysctls?.["net.ipv4.ip_forward"];
  assert.equal(String(value), "0", "the shop, now on nordvik and ai, never routes between them");
});

test("the model is locked, resettable, 65534:65534, 2g/64, ai only at 10.73.0.10, no ports, volumes or environment, the gate's flags, and a healthcheck on its address", () => {
  const s = svc("llm") as Service & { tmpfs?: string[]; command?: string[]; build?: { dockerfile?: string } };
  assert.deepEqual(s.profiles, ["ai"]);
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(s.user, "65534:65534", "nobody: the image sets no user");
  assert.equal(String(s.mem_limit), bytes("2g"), "mem_limit 2g");
  assert.equal(s.pids_limit, 64, "pids_limit 64");
  assert.ok(!s.ports?.length, "the model publishes nothing");
  assert.ok(!s.volumes?.length, "the weights are in the image, nothing is mounted");
  assert.ok((s.tmpfs ?? []).includes("/tmp:mode=1777"), `a /tmp tmpfs: ${s.tmpfs?.join(" ")}`);
  assert.deepEqual(netNames(s), ["ai"], "ai only, never nordvik");
  assert.equal(s.image, undefined, "build: only, the image is pinned in the Dockerfile (P-F15)");
  assert.ok(s.build?.dockerfile?.endsWith("targets/llm/Dockerfile") ?? false, `builds targets/llm/Dockerfile: ${s.build?.dockerfile}`);
  assert.equal(Number((s as { cpus?: unknown }).cpus), 4, "cpus 4: one generation can't take the host");
  assert.deepEqual(s.command, ["--host", "10.73.0.10", "--port", "8080", "--jinja", "-c", "4096", "-np", "1", "-t", "4", "--temp", "0", "--seed", "42", "-n", "400", "--no-slots", "--no-webui", "-m", "/models/qwen2.5-1.5b-instruct-q4_k_m.gguf"]);
  assert.deepEqual(s.environment ?? {}, {}, "nothing in its environment (the image's own LLAMA_ARG_HOST is overridden by --host)");
  assert.deepEqual(s.healthcheck?.test, ["CMD", "curl", "-fsS", "-m", "2", "-o", "/dev/null", "http://10.73.0.10:8080/health"], "a probe on the bound address (P-F17)");
});

test("no service on build is on an A10 network, front, control or edge, and the attacker is never on build", () => {
  for (const name of membersOf("build")) {
    for (const n of [...A10_NETWORKS, "front", "control", "edge"]) assert.ok(!netNames(svc(name)).includes(n), `${name} is on build and ${n}`);
  }
  for (const name of ["attacker", "presenter", "gateway", "resetter", "victim", "shop", "portal"]) assert.ok(!netNames(svc(name)).includes("build"), `${name} on build`);
});

test("the attacker is never on backend or imds", () => {
  const nets = netNames(svc("attacker"));
  for (const n of ["backend", "imds"]) assert.ok(!nets.includes(n), `attacker on ${n}`);
});

test("the presenter, gateway, resetter and victim are on none of the A10 networks", () => {
  for (const name of ["presenter", "gateway", "resetter", "victim"]) {
    for (const n of A10_NETWORKS) assert.ok(!netNames(svc(name)).includes(n), `${name} on ${n}`);
  }
});

test("every A10 service present is bounded by its limits", () => {
  for (const [name, [mem, pids]] of Object.entries(NEW_LIMITS)) {
    const s = compose.services[name];
    if (!s) continue;
    assert.equal(String(s.mem_limit), bytes(mem), `${name} mem_limit ${mem}`);
    assert.equal(s.pids_limit, pids, `${name} pids_limit ${pids}`);
  }
});

test("redis is locked, resettable, user 999:1000, mem 64m, pids 32, tmpfs /data, no ports, at 10.69.0.21, and its config is mounted read-only", () => {
  const r = svc("redis") as Service & { tmpfs?: string[]; command?: string[] };
  assert.match(r.image ?? "", /^redis:7\.4-alpine@sha256:[0-9a-f]{64}$/, "the official redis:7.4-alpine, pinned");
  assert.equal(r.read_only, true);
  assert.ok(r.security_opt?.includes("no-new-privileges:true"));
  assert.deepEqual(caps(r.cap_drop), ["ALL"]);
  assert.ok(!r.cap_add?.length, "no capabilities");
  assert.equal(r.labels?.["nordvik.resettable"], "true");
  assert.equal(r.user, "999:1000", "the image's redis user");
  assert.equal(String(r.mem_limit), bytes("64m"));
  assert.equal(r.pids_limit, 32);
  assert.ok(!r.ports?.length, "redis publishes nothing");
  assert.deepEqual(netNames(r), ["backend"]);
  assert.equal(netEntry(r, "backend")?.ipv4_address, "10.69.0.21");
  const tmpfs = r.tmpfs ?? [];
  assert.ok(tmpfs.includes("/data:uid=999,gid=1000,mode=0700"), `/data on tmpfs, owned by redis: ${tmpfs.join(" ")}`);
  assert.ok(tmpfs.some((t) => t.split(":")[0] === "/tmp"), "/tmp on tmpfs");
  assert.deepEqual(r.command, ["redis-server", "/usr/local/etc/redis/redis.conf"]);
  assert.deepEqual(
    (r.volumes ?? []).map((v) => [v.source?.replace(/^.*\/targets\//, "targets/"), v.target, v.read_only]),
    [["targets/services/redis.conf", "/usr/local/etc/redis/redis.conf", true]],
    "only its config, read-only",
  );
  assert.deepEqual(r.healthcheck?.test, ["CMD", "redis-cli", "-h", "10.69.0.21", "ping"]);
  // The config itself (R5): bound to its backend address, nothing persisted, the dangerous commands refused.
  const conf = readFileSync(new URL("../../targets/services/redis.conf", import.meta.url), "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  for (const line of [
    "bind 10.69.0.21",
    "protected-mode no",
    'save ""',
    "appendonly no",
    "maxmemory 32mb",
    "maxmemory-policy allkeys-lru",
    "enable-protected-configs no",
    "enable-debug-command no",
    "enable-module-command no",
    "user default on nopass ~* &* +@all -@dangerous -@scripting",
  ]) assert.ok(conf.includes(line), `redis.conf: ${line}`);
  assert.equal(conf.filter((l) => l.startsWith("user ")).length, 1, "one ACL user, the default");
});

// The stand-in services (Task 2): one image, one command each, on their own network only (R2, R4).
const STAND_INS: Record<string, { net: string; ip: string; aliases: string[] }> = {
  ops: { net: "backend", ip: "10.69.0.20", aliases: ["admin.nordvik.internal"] },
  metadata: { net: "imds", ip: "169.254.169.254", aliases: ["instance-data"] },
  partner: { net: "internet", ip: "198.51.100.80", aliases: ["www.fjallgear.example", "www.ledgerly.example", "hooks.ledgerly.example", "invoices.ledgerly.example"] },
};

test("ops, metadata and partner are locked, resettable, node, bounded, on their own network at their address, with no ports", () => {
  for (const [name, { net, ip, aliases }] of Object.entries(STAND_INS)) {
    const s = svc(name) as Service & {
      tmpfs?: string[];
      command?: string[];
      build?: { context?: string; dockerfile?: string };
      networks?: Record<string, { ipv4_address?: string; aliases?: string[] } | null>;
      depends_on?: Record<string, { condition?: string }>;
    };
    assert.equal(s.read_only, true, `${name} read_only`);
    assert.ok(s.security_opt?.includes("no-new-privileges:true"), `${name} no-new-privileges`);
    assert.deepEqual(caps(s.cap_drop), ["ALL"], `${name} cap_drop`);
    assert.ok(!s.cap_add?.length, `${name} adds no capabilities`);
    assert.equal(s.labels?.["nordvik.resettable"], "true", `${name} resettable`);
    assert.equal(s.user, "node", `${name} user`);
    const [mem, pids] = NEW_LIMITS[name]!;
    assert.equal(String(s.mem_limit), bytes(mem), `${name} mem_limit ${mem}`);
    assert.equal(s.pids_limit, pids, `${name} pids_limit ${pids}`);
    assert.ok(!s.ports?.length, `${name} publishes nothing`);
    assert.ok(!s.volumes?.length, `${name} mounts nothing`);
    assert.ok((s.tmpfs ?? []).some((t) => t.split(":")[0] === "/tmp"), `${name} /tmp on tmpfs`);
    assert.deepEqual(netNames(s), [net], `${name} is on ${net} only`);
    const entry = netEntry(s, net) as { ipv4_address?: string; aliases?: string[] } | null;
    assert.equal(entry?.ipv4_address, ip, `${name} at ${ip}`);
    assert.deepEqual([...(entry?.aliases ?? [])].sort(), [...aliases].sort(), `${name} aliases`);
    assert.ok(s.build?.dockerfile?.endsWith("targets/services/Dockerfile") ?? false, `${name} builds targets/services/Dockerfile: ${s.build?.dockerfile}`);
    assert.deepEqual(s.command, ["node", `targets/services/src/${name}.ts`], `${name} command`);
    assert.equal(s.environment?.["LISTEN"], `${ip}:80`, `${name} LISTEN`);
    assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/127\.0\.0\.1:80\/healthz/, `${name} healthcheck on its loopback listener`);
  }
  const ops = svc("ops") as Service & { depends_on?: Record<string, { condition?: string }> };
  assert.equal(ops.depends_on?.["redis"]?.condition, "service_healthy", "ops waits for redis (it seeds it)");
  assert.equal(ops.environment?.["REDIS_URL"], "redis://10.69.0.21:6379");
  assert.doesNotMatch(nginx, /10\.69\.0\.20|169\.254\.169\.254|198\.51\.100\.80/, "the gateway proxies to none of them");
});

// The A05 storage stand-in (R2, R3, R20): an S3-compatible bucket service on nordvik, behind the shop's CDN path.
test("storage is locked, resettable, user node, 96m/32, nordvik only at 10.68.0.16, no ports, LISTEN is 10.68.0.16:9000, and it is in no service's resetWith", () => {
  const s = svc("storage") as Service & { tmpfs?: string[]; command?: string[]; build?: { dockerfile?: string } };
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable (Reset everything and the containment rules cover it)");
  assert.equal(s.user, "node");
  assert.equal(String(s.mem_limit), bytes("96m"), "mem_limit 96m");
  assert.equal(s.pids_limit, 32, "pids_limit 32");
  assert.ok(!s.ports?.length, "storage publishes nothing");
  assert.ok(!s.volumes?.length, "storage mounts nothing");
  assert.ok((s.tmpfs ?? []).some((t) => t.split(":")[0] === "/tmp"), "/tmp on tmpfs");
  assert.deepEqual(netNames(s), ["nordvik"], "nordvik only");
  const ip = netEntry(s, "nordvik")?.ipv4_address ?? "";
  assert.equal(ip, "10.68.0.16");
  assert.ok(Number(ip.split(".")[3]) < 128, "a fixed address below the dynamic range");
  assert.ok(s.build?.dockerfile?.endsWith("targets/services/Dockerfile") ?? false, `builds targets/services/Dockerfile: ${s.build?.dockerfile}`);
  assert.deepEqual(s.command, ["node", "targets/services/src/storage.ts"]);
  assert.equal(s.environment?.["LISTEN"], "10.68.0.16:9000");
  assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/127\.0\.0\.1:9000\/healthz/, "a healthcheck on its loopback listener");
  // The shop reaches it at its literal address (the CDN path, R3), and waits for it.
  const shop = svc("shop") as Service & { depends_on?: Record<string, { condition?: string }> };
  assert.equal(shop.environment?.["STORAGE_URL"], "http://10.68.0.16:9000");
  assert.equal(shop.depends_on?.["storage"]?.condition, "service_healthy", "the shop waits for storage");
  // The gateway proxies nothing to it: the Victim pane reaches the bucket only through the shop (R3).
  assert.doesNotMatch(nginx, /10\.68\.0\.16/, "the gateway proxies nothing to storage");
  // It holds no state, so no lesson Reset restarts it (R20); it is still in Reset everything by its label.
  const config = readFileSync(new URL("../../presenter/src/config.ts", import.meta.url), "utf8");
  const lists = [...config.matchAll(/resetWith:\s*\[([^\]]*)\]/g)].map((m) => m[1]!);
  assert.ok(lists.length >= 3, "the services' resetWith lists are found");
  for (const list of lists) assert.doesNotMatch(list, /"storage"/, `storage in resetWith [${list}]`);
});

// The A08 vendor stand-in (R10, R14): Fjordpay's CDN (and later the public npm registry) behind the a08 profile.
test("vendors is locked, resettable, node, 96m/32, a 16m /tmp, nordvik only at 10.68.0.18 with its two names, no ports, LISTEN 10.68.0.18:80, and the shop reads it without depending on it", () => {
  const s = svc("vendors") as Service & { tmpfs?: string[]; command?: string[]; build?: { dockerfile?: string }; profiles?: string[] };
  assert.deepEqual(s.profiles, ["a08"]);
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(s.user, "node");
  assert.equal(String(s.mem_limit), bytes("96m"), "mem_limit 96m");
  assert.equal(s.pids_limit, 32, "pids_limit 32");
  assert.ok(!s.ports?.length, "vendors publishes nothing");
  assert.ok(!s.volumes?.length, "vendors mounts nothing");
  assert.ok((s.tmpfs ?? []).includes("/tmp:mode=1777,size=16m"), `a bounded /tmp: ${s.tmpfs?.join(" ")}`);
  assert.deepEqual(netNames(s), ["nordvik"], "nordvik only");
  const entry = netEntry(s, "nordvik") as { ipv4_address?: string; aliases?: string[] } | null;
  assert.equal(entry?.ipv4_address, "10.68.0.18");
  assert.deepEqual([...(entry?.aliases ?? [])].sort(), ["cdn.fjordpay.example", "registry.npmjs.example"]);
  assert.ok(s.build?.dockerfile?.endsWith("targets/services/Dockerfile") ?? false, `builds targets/services/Dockerfile: ${s.build?.dockerfile}`);
  assert.deepEqual(s.command, ["node", "targets/services/src/vendors.ts"]);
  assert.equal(s.environment?.["LISTEN"], "10.68.0.18:80");
  assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/127\.0\.0\.1:80\/healthz/, "a healthcheck on its loopback listener");
  const shop = svc("shop") as Service & { depends_on?: Record<string, unknown> };
  assert.equal(shop.environment?.["CDN_URL"], "http://10.68.0.18");
  assert.equal(shop.depends_on?.["vendors"], undefined, "the shop does not wait for a profiled service");
  assert.doesNotMatch(nginx, /10\.68\.0\.18/, "the gateway proxies nothing to vendors");
  // API4:2023 (P-F12): Fjordtext's SMS API answers the portal alone, and the portal reads it at its literal address.
  assert.equal(s.environment?.["SMS_CLIENTS"], "10.68.0.12");
  const portal = svc("portal") as Service & { depends_on?: Record<string, unknown> };
  assert.equal(portal.environment?.["SMS_URL"], "http://10.68.0.18");
  assert.equal(portal.depends_on?.["vendors"], undefined, "the portal does not wait for a profiled service");
});

// The A08 preferences service (R5, R14): node-serialize in a child process, behind the a08 profile, answering the portal alone.
test("prefs is locked, resettable, node, 128m/32, a 16m /tmp, named prefs, nordvik only at 10.68.0.21, no ports, PREFS_LISTEN and PREFS_CLIENTS, and the portal reads it without depending on it", () => {
  const s = svc("prefs") as Service & { tmpfs?: string[]; command?: string[]; build?: { dockerfile?: string }; profiles?: string[]; hostname?: string };
  assert.deepEqual(s.profiles, ["a08"]);
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(s.user, "node");
  assert.equal(String(s.mem_limit), bytes("128m"), "mem_limit 128m");
  assert.equal(s.pids_limit, 32, "pids_limit 32");
  assert.ok(!s.ports?.length, "prefs publishes nothing");
  assert.ok(!s.volumes?.length, "prefs mounts nothing");
  assert.ok((s.tmpfs ?? []).includes("/tmp:mode=1777,size=16m"), `a bounded /tmp: ${s.tmpfs?.join(" ")}`);
  assert.equal(s.hostname, "prefs", "the hostname the lesson's payload prints");
  assert.deepEqual(netNames(s), ["nordvik"], "nordvik only");
  const entry = netEntry(s, "nordvik") as { ipv4_address?: string; aliases?: string[] } | null;
  assert.equal(entry?.ipv4_address, "10.68.0.21");
  assert.ok(!entry?.aliases?.length, "no other names");
  assert.ok(s.build?.dockerfile?.endsWith("targets/prefs/Dockerfile") ?? false, `builds targets/prefs/Dockerfile: ${s.build?.dockerfile}`);
  assert.equal(s.environment?.["PREFS_LISTEN"], "10.68.0.21:4300");
  assert.equal(s.environment?.["PREFS_CLIENTS"], "10.68.0.12");
  assert.deepEqual(Object.keys(s.environment ?? {}).sort(), ["PREFS_CLIENTS", "PREFS_LISTEN"], "nothing else in its environment");
  assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/10\.68\.0\.21:4300\/healthz/, "a healthcheck on its own address");
  const portal = svc("portal") as Service & { depends_on?: Record<string, unknown> };
  assert.equal(portal.environment?.["PREFS_URL"], "http://10.68.0.21:4300");
  assert.equal(portal.depends_on?.["prefs"], undefined, "the portal does not wait for a profiled service");
  assert.doesNotMatch(nginx, /10\.68\.0\.21/, "the gateway proxies nothing to prefs");
});

// The A08 desktop agent (R7, R14, F3): Erik's laptop, behind the a08 profile; it fetches its CA and release key from the
// portal's nordvik address and everything else through the hotel Wi-Fi.
test("the agent is locked, resettable, node, 128m/32, a 32m /tmp, named eriks-laptop, nordvik only at 10.68.0.22, no ports, and waits for the portal", () => {
  const s = svc("agent") as Service & { tmpfs?: string[]; build?: { dockerfile?: string }; profiles?: string[]; hostname?: string; depends_on?: Record<string, { condition?: string }> };
  assert.deepEqual(s.profiles, ["a08"]);
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(s.user, "node");
  assert.equal(String(s.mem_limit), bytes("128m"), "mem_limit 128m");
  assert.equal(s.pids_limit, 32, "pids_limit 32");
  assert.ok(!s.ports?.length, "the agent publishes nothing");
  assert.ok(!s.volumes?.length, "the agent mounts nothing");
  assert.ok((s.tmpfs ?? []).includes("/tmp:mode=1777,size=32m"), `a bounded /tmp: ${s.tmpfs?.join(" ")}`);
  assert.equal(s.hostname, "eriks-laptop", "the hostname the lesson's install.sh prints");
  assert.deepEqual(netNames(s), ["nordvik"], "nordvik only");
  const entry = netEntry(s, "nordvik") as { ipv4_address?: string; aliases?: string[] } | null;
  assert.equal(entry?.ipv4_address, "10.68.0.22");
  assert.ok(!entry?.aliases?.length, "no other names");
  assert.ok(s.build?.dockerfile?.endsWith("targets/agent/Dockerfile") ?? false, `builds targets/agent/Dockerfile: ${s.build?.dockerfile}`);
  assert.deepEqual(s.environment, { AGENT_LISTEN: "10.68.0.22:4400", AGENT_PROXY: "10.68.0.20:3128", AGENT_PORTAL: "http://10.68.0.12:3000" });
  assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/10\.68\.0\.22:4400\/healthz/, "a healthcheck on its own address");
  assert.deepEqual(Object.keys(s.depends_on ?? {}), ["portal"]);
  assert.equal(s.depends_on?.["portal"]?.condition, "service_healthy");
  const attacker = svc("attacker");
  assert.equal(attacker.environment?.["WIFI_AGENT"], "10.68.0.22", "the Wi-Fi's agent is this address");
  assert.doesNotMatch(nginx, /10\.68\.0\.22/, "the gateway proxies nothing to the agent");
});

// The A08 internal npm registry and build server (R6, R14): behind the a08 profile; the builder on build only, the
// registry listening on build and reaching its uplink from nordvik; the intranet asks the builder without waiting for it.
test("the registry is locked, resettable, node, 256m/64, a 32m /tmp, at 10.68.0.19 and 10.70.0.20 with forwarding off, no ports, and listens on its build address only", () => {
  const s = svc("registry") as Service & { tmpfs?: string[]; build?: { dockerfile?: string }; profiles?: string[]; environment?: Record<string, string> };
  assert.deepEqual(s.profiles, ["a08"]);
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(s.user, "node");
  assert.equal(String(s.mem_limit), bytes("256m"), "mem_limit 256m");
  assert.equal(s.pids_limit, 64, "pids_limit 64");
  assert.ok(!s.ports?.length, "the registry publishes nothing");
  assert.ok(!s.volumes?.length, "the registry mounts nothing");
  assert.ok((s.tmpfs ?? []).includes("/tmp:mode=1777,size=32m"), `a bounded /tmp: ${s.tmpfs?.join(" ")}`);
  assert.deepEqual(netNames(s), ["build", "nordvik"]);
  assert.equal(netEntry(s, "nordvik")?.ipv4_address, "10.68.0.19");
  assert.equal(netEntry(s, "build")?.ipv4_address, "10.70.0.20");
  for (const n of ["nordvik", "build"]) assert.ok(!(netEntry(s, n) as { aliases?: string[] } | null)?.aliases?.length, `no other names on ${n}`);
  const value = Array.isArray(s.sysctls) ? s.sysctls.find((x) => x.startsWith("net.ipv4.ip_forward="))?.split("=")[1] : s.sysctls?.["net.ipv4.ip_forward"];
  assert.equal(String(value), "0", "the registry never routes between nordvik and build");
  assert.ok(s.build?.dockerfile?.endsWith("targets/registry/Dockerfile") ?? false, `builds targets/registry/Dockerfile: ${s.build?.dockerfile}`);
  assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/10\.70\.0\.20:4873\/-\/ping/, "a healthcheck on its own address");
  const config = readFileSync(new URL("../../targets/registry/config.yaml", import.meta.url), "utf8");
  assert.deepEqual([...config.matchAll(/^listen:\s*(.+)$/gm)].map((m) => m[1]!.trim()), ["10.70.0.20:4873"], "Verdaccio listens on the build address alone");
  assert.match(config, /^\s+max_users: -1$/m, "registration is off");
  assert.deepEqual([...config.matchAll(/^\s+url:\s*(.+)$/gm)].map((m) => m[1]!.trim()), ["http://registry.npmjs.example/"], "one uplink, the public npm stand-in");
  assert.doesNotMatch(nginx, /10\.68\.0\.19|10\.70\.0\.20/, "the gateway proxies nothing to the registry");
});

test("the builder is locked, resettable, node, 384m/128, a 128m /tmp, named builder, build only at 10.70.0.10, no ports, BUILDER_LISTEN, BUILDER_CLIENTS and the forge's address, and the intranet reaches it without depending on it", () => {
  const s = svc("builder") as Service & { tmpfs?: string[]; build?: { dockerfile?: string }; profiles?: string[]; hostname?: string; environment?: Record<string, string> };
  assert.deepEqual(s.profiles, ["a08"]);
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(s.user, "node");
  assert.equal(String(s.mem_limit), bytes("384m"), "mem_limit 384m");
  assert.equal(s.pids_limit, 128, "pids_limit 128");
  assert.ok(!s.ports?.length, "the builder publishes nothing");
  assert.ok(!s.volumes?.length, "the builder mounts nothing");
  assert.ok((s.tmpfs ?? []).includes("/tmp:mode=1777,size=128m"), `a bounded /tmp: ${s.tmpfs?.join(" ")}`);
  assert.equal(s.hostname, "builder", "the hostname the lesson's package prints");
  assert.deepEqual(netNames(s), ["build"], "build only");
  assert.equal(netEntry(s, "build")?.ipv4_address, "10.70.0.10");
  assert.ok(s.build?.dockerfile?.endsWith("targets/builder/Dockerfile") ?? false, `builds targets/builder/Dockerfile: ${s.build?.dockerfile}`);
  // P-F1, P-F10: /build stays the intranet's; the CI/CD lab's archives come from the forge's build face, and its run
  // endpoint (Task 3) takes runs from the forge's build address alone.
  assert.deepEqual(
    s.environment,
    { BUILDER_LISTEN: "10.70.0.10:4200", BUILDER_CLIENTS: FIXED_IPS["intranet"]!["build"], FORGE_URL: `http://${FIXED_IPS["forge"]!["build"]}:3000`, FORGE_ADDR: FIXED_IPS["forge"]!["build"] },
    "nothing else in its environment",
  );
  assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/10\.70\.0\.10:4200\/healthz/, "a healthcheck on its own address");
  const intranet = svc("intranet") as Service & { depends_on?: Record<string, unknown> };
  assert.equal(intranet.environment?.["BUILDER_URL"], "http://10.70.0.10:4200");
  for (const name of ["builder", "registry", "vendors"]) assert.equal(intranet.depends_on?.[name], undefined, `the intranet does not wait for ${name}`);
  assert.doesNotMatch(nginx, /10\.70\.0\.10/, "the gateway proxies nothing to the builder");
});

// The CI/CD lab's forge, Nordvik Git (S-1, P-F9): behind the cicd profile; git on its nordvik face, archives and the
// read-only API on its build face for the builder and the intranet alone; it never routes between the two.
test("the forge is locked, resettable, node, 192m/64, a 64m /tmp, at 10.68.0.23 and 10.70.0.23 with forwarding off, no ports or volumes, its listeners and clients, and nothing waits for it", () => {
  const s = svc("forge") as Service & { tmpfs?: string[]; build?: { dockerfile?: string }; hostname?: string };
  assert.deepEqual(s.profiles, ["cicd"]);
  assert.equal(s.read_only, true, "read_only");
  assert.ok(s.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(s.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!s.cap_add?.length, "adds no capabilities");
  assert.equal(s.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(s.user, "node");
  assert.equal(String(s.mem_limit), bytes("192m"), "mem_limit 192m");
  assert.equal(s.pids_limit, 64, "pids_limit 64");
  assert.ok(!s.ports?.length, "the forge publishes nothing");
  assert.ok(!s.volumes?.length, "the forge mounts nothing");
  assert.ok((s.tmpfs ?? []).includes("/tmp:mode=1777,size=64m"), `a bounded /tmp: ${s.tmpfs?.join(" ")}`);
  assert.deepEqual(netNames(s), ["build", "nordvik"]);
  assert.equal(netEntry(s, "nordvik")?.ipv4_address, "10.68.0.23");
  assert.equal(netEntry(s, "build")?.ipv4_address, "10.70.0.23");
  assert.ok(Number("10.68.0.23".split(".")[3]) < 128, "a fixed nordvik address below the dynamic range");
  for (const n of ["nordvik", "build"]) assert.ok(!(netEntry(s, n) as { aliases?: string[] } | null)?.aliases?.length, `no other names on ${n}`);
  const value = Array.isArray(s.sysctls) ? s.sysctls.find((x) => x.startsWith("net.ipv4.ip_forward="))?.split("=")[1] : s.sysctls?.["net.ipv4.ip_forward"];
  assert.equal(String(value), "0", "the forge never routes between nordvik and build");
  assert.ok(s.build?.dockerfile?.endsWith("targets/forge/Dockerfile") ?? false, `builds targets/forge/Dockerfile: ${s.build?.dockerfile}`);
  assert.deepEqual(
    s.environment,
    {
      FORGE_NORDVIK_LISTEN: "10.68.0.23:3000",
      FORGE_BUILD_LISTEN: "10.70.0.23:3000",
      FORGE_API_CLIENTS: FIXED_IPS["intranet"]!["build"],
      FORGE_ARCHIVE_CLIENTS: FIXED_IPS["builder"]!["build"],
      BUILDER_URL: `http://${FIXED_IPS["builder"]!["build"]}:4200`,
    },
    "nothing else in its environment",
  );
  // Task 3: the intranet's IT pages read the forge's API on build; the builder takes runs from the forge only (P-F1).
  assert.equal(svc("intranet").environment?.["FORGE_URL"], "http://10.70.0.23:3000");
  assert.equal(svc("builder").environment?.["FORGE_ADDR"], "10.70.0.23");
  assert.equal(svc("builder").environment?.["BUILDER_CLIENTS"], FIXED_IPS["intranet"]!["build"], "the intranet builds, it never runs a pipeline");
  assert.match((s.healthcheck?.test ?? []).join(" "), /http:\/\/127\.0\.0\.1:3000\/healthz/, "a healthcheck on its loopback listener");
  for (const [name, other] of entries) assert.equal(other.depends_on?.["forge"], undefined, `${name} waits for the forge`);
  assert.doesNotMatch(nginx, /10\.68\.0\.23|10\.70\.0\.23/, "the gateway proxies nothing to the forge");
  const docker = readFileSync(new URL("../../targets/forge/Dockerfile", import.meta.url), "utf8");
  assert.match(docker, /apt-get install -y --no-install-recommends git\b/, "Debian's git from the pinned image");
  assert.match(docker, /^USER node$/m, "the image runs as node");
  assert.match(docker, /^COPY --from=seed \/out \/opt\/forge-seed$/m, "the seed repositories come from the discarded stage");
});

// The A06 image converter (R12, R15): behind the a06 profile, on nordvik only, answering the portal alone.
test("the profiled services are the converter under a06, the A08 services under a08, the log store under a09, the model under ai and the forge under cicd; the plain config has no converter", () => {
  assert.deepEqual(PROFILED, { converter: "a06", vendors: "a08", registry: "a08", builder: "a08", prefs: "a08", agent: "a08", logstore: "a09", llm: "ai", forge: "cicd" });
  assert.equal(plain.services["forge"], undefined, "a plain `docker compose up` has no forge");
  assert.equal(plain.services["llm"], undefined, "a plain `docker compose up` has no model");
  assert.equal(plain.services["logstore"], undefined, "a plain `docker compose up` has no log store");
  assert.deepEqual(
    entries.filter(([, s]) => s.profiles?.length).map(([n, s]) => [n, s.profiles]).sort(),
    Object.entries(PROFILED).filter(([n]) => !NOT_YET.has(n)).map(([n, p]) => [n, [p]]).sort(),
  );
  assert.equal(plain.services["converter"], undefined, "a plain `docker compose up` has no converter");
});

test("the converter is locked, resettable, node, 192m/32, nordvik only at 10.68.0.17, no ports, and only the portal may convert", () => {
  const c = svc("converter") as Service & { tmpfs?: string[]; build?: { dockerfile?: string } };
  assert.equal(c.read_only, true, "read_only");
  assert.ok(c.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(c.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!c.cap_add?.length, "adds no capabilities");
  assert.equal(c.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(c.user, "node");
  assert.equal(String(c.mem_limit), bytes("192m"), "mem_limit 192m");
  assert.equal(c.pids_limit, 32, "pids_limit 32");
  assert.ok(!c.ports?.length, "the converter publishes nothing");
  assert.ok(!c.volumes?.length, "the converter mounts nothing");
  assert.ok((c.tmpfs ?? []).includes("/tmp:mode=1777,size=16m"), `a bounded /tmp: ${c.tmpfs?.join(" ")}`);
  assert.deepEqual(netNames(c), ["nordvik"], "nordvik only: not on backend, whose hosts A10's port scan lists");
  const ip = netEntry(c, "nordvik")?.ipv4_address ?? "";
  assert.equal(ip, "10.68.0.17");
  assert.ok(Number(ip.split(".")[3]) < 128, "a fixed address below the dynamic range");
  assert.ok(c.build?.dockerfile?.endsWith("targets/converter/Dockerfile") ?? false, `builds targets/converter/Dockerfile: ${c.build?.dockerfile}`);
  assert.equal(c.environment?.["CONVERTER_LISTEN"], "10.68.0.17:4100");
  assert.equal(c.environment?.["CONVERTER_CLIENTS"], FIXED_IPS["portal"]!["nordvik"], "only the portal's address may convert");
  assert.match((c.healthcheck?.test ?? []).join(" "), /http:\/\/10\.68\.0\.17:4100\/healthz/);
  const portal = svc("portal") as Service & { depends_on?: Record<string, unknown> };
  assert.equal(portal.environment?.["CONVERTER_URL"], "http://10.68.0.17:4100");
  assert.equal(portal.depends_on?.["converter"], undefined, "the portal starts without the converter");
  assert.doesNotMatch(nginx, /10\.68\.0\.17/, "the gateway proxies nothing to the converter");
  const config = readFileSync(new URL("../../presenter/src/config.ts", import.meta.url), "utf8");
  for (const [, list] of config.matchAll(/resetWith:\s*\[([^\]]*)\]/g)) assert.doesNotMatch(list!, /"converter"/, `converter in resetWith [${list}]`);
});

// The fetch worker (Task 3, R1, R4): on backend, imds and internet only, never nordvik, front, control or edge.
test("the fetcher is locked, resettable, node, bounded, on the three A10 networks at its addresses, with no ports or volumes", () => {
  const f = svc("fetcher") as Service & { tmpfs?: string[]; build?: { dockerfile?: string }; command?: string[] };
  assert.equal(f.read_only, true, "read_only");
  assert.ok(f.security_opt?.includes("no-new-privileges:true"), "no-new-privileges");
  assert.deepEqual(caps(f.cap_drop), ["ALL"], "cap_drop");
  assert.ok(!f.cap_add?.length, "adds no capabilities");
  assert.equal(f.labels?.["nordvik.resettable"], "true", "resettable");
  assert.equal(f.user, "node");
  assert.equal(String(f.mem_limit), bytes("256m"));
  assert.equal(f.pids_limit, 64);
  assert.ok(!f.ports?.length, "publishes nothing");
  assert.ok(!f.volumes?.length, "mounts nothing (no Docker socket, no host path)");
  assert.deepEqual(f.tmpfs, ["/tmp:mode=1777,size=16m"], "a bounded /tmp only");
  assert.deepEqual(netNames(f), ["backend", "imds", "internet"]);
  for (const n of ["nordvik", "front", "control", "edge", "default"]) assert.ok(!netNames(f).includes(n), `fetcher on ${n}`);
  for (const [n, ip] of Object.entries(FIXED_IPS["fetcher"]!)) assert.equal(netEntry(f, n)?.ipv4_address, ip, `fetcher on ${n}`);
  assert.ok(f.build?.dockerfile?.endsWith("targets/fetcher/Dockerfile") ?? false, `builds targets/fetcher/Dockerfile: ${f.build?.dockerfile}`);
  assert.equal(f.environment?.["FETCHER_LISTEN"], "10.69.0.10:4000", "the API on its backend address only");
  assert.equal(f.environment?.["FETCHER_CLIENTS"], "10.69.0.12", "only the portal's backend address may call it");
  assert.equal(f.environment?.["LEDGERLY_API_KEY"], "DEMO-LEDGERLY-API-KEY-NOT-REAL"); // secret-scan:allow
  assert.equal(f.environment?.["CACHE_URL"], "redis://cache.nordvik.internal:6379");
  assert.ok(!Object.keys(f.environment ?? {}).some((k) => /TRACE|PRESENTER/.test(k)), "the worker knows no presenter or trace endpoint");
  assert.match((f.healthcheck?.test ?? []).join(" "), /http:\/\/10\.69\.0\.10:4000\/healthz/, "healthcheck on its API address");
  assert.doesNotMatch(nginx, /10\.69\.0\.10|169\.254\.169\.10|198\.51\.100\.10\b/, "the gateway proxies to none of its addresses");
  const docker = readFileSync(new URL("../../targets/fetcher/Dockerfile", import.meta.url), "utf8");
  assert.match(docker, /apt-get install -y --no-install-recommends curl/, "Debian's curl, nothing recommended");
  assert.match(docker, /^USER node$/m, "the image runs as node");
});

test("the portal is on nordvik, backend and ai only (never front, control or edge), at its fixed addresses, and reaches the worker and Redis by address", () => {
  const p = svc("portal") as Service & { depends_on?: Record<string, { condition?: string }> };
  assert.deepEqual(netNames(p), ["ai", "backend", "nordvik"]);
  for (const n of ["front", "control", "edge", "imds", "internet", "default"]) assert.ok(!netNames(p).includes(n), `portal on ${n}`);
  assert.equal(netEntry(p, "nordvik")?.ipv4_address, "10.68.0.12");
  assert.equal(netEntry(p, "backend")?.ipv4_address, "10.69.0.12", "the address the worker lets call it (FETCHER_CLIENTS)");
  assert.equal(svc("fetcher").environment?.["FETCHER_CLIENTS"], "10.69.0.12");
  assert.equal(p.environment?.["FETCHER_URL"], "http://10.69.0.10:4000", "a literal address: the portal resolves no name");
  assert.equal(p.environment?.["REDIS_URL"], "redis://10.69.0.21:6379");
  assert.equal(p.environment?.["PORTAL_BIND"], "10.68.0.12,127.0.0.1", "it serves on nordvik and loopback only, nothing on its backend address");
  assert.equal(p.depends_on?.["fetcher"]?.condition, "service_healthy");
  assert.equal(p.depends_on?.["redis"]?.condition, "service_healthy");
  assert.deepEqual(p.ports ?? [], [], "the portal publishes nothing: only the gateway does");
});

test("the portal's alias portal.nordvik.example is on nordvik only, and it serves :80 and :443 on its nordvik address only (A02)", () => {
  const p = svc("portal");
  assert.deepEqual((netEntry(p, "nordvik") as { aliases?: string[] } | null)?.aliases, ["portal.nordvik.example"]);
  assert.equal((netEntry(p, "backend") as { aliases?: string[] } | null)?.aliases, undefined, "no alias on backend");
  assert.equal(p.environment?.["PORTAL_TLS_BIND"], "10.68.0.12", "the TLS face listens on its nordvik address, never a wildcard or its backend address");
  assert.ok(!/10\.68\.0\.12(:(80|443)\b|\s*;)|https:\/\/|portal\.nordvik\.example/.test(nginx), "nginx proxies to no portal :80 or :443 (no bare address, no https upstream, no name)");
});

test("no key, certificate or PEM file is tracked, and the portal's build keeps the lab CA key in a discarded stage (A02)", () => {
  const tracked = execFileSync("git", ["ls-files"], { cwd: new URL("../..", import.meta.url), encoding: "utf8" }).split("\n").filter(Boolean);
  assert.deepEqual(tracked.filter((f) => /\.(pem|key|crt)$/.test(f)), []);
  const docker = readFileSync(new URL("../../targets/portal/Dockerfile", import.meta.url), "utf8");
  const stages = docker.split(/^FROM /m).slice(1);
  const last = stages[stages.length - 1]!;
  assert.ok(stages.length >= 3, "a CA build stage exists");
  assert.ok(!/ca\.key/.test(last), "the final stage never names the CA key");
  const sources = [...last.matchAll(/^COPY --from=tls\b[^\n]*$/gm)].flatMap((m) => m[0].split(/\s+/).filter((t) => t.startsWith("/out/")));
  assert.deepEqual(sources.sort(), ["/out/ca.crt", "/out/leaf.crt", "/out/leaf.key"], "the final stage copies exactly the leaf key and the two certificates");
  assert.match(last, /COPY --from=\w+ --chown=node:node --chmod=0400 \/out\/leaf\.key \/opt\/portal-tls\/leaf\.key/);
});

test("nginx proxies to no A10 address", () => {
  for (const prefix of ["10.69.", "169.254.", "198.51.100."]) assert.ok(!nginx.includes(prefix), `nginx.conf mentions ${prefix}`);
});

test("every resettable service runs as a non-root user", () => {
  for (const [name, s] of entries) {
    if (s.labels?.["nordvik.resettable"] !== "true") continue;
    assert.ok(s.user && !ROOTISH.test(s.user), `${name} user ${s.user}`);
  }
  assert.equal(svc("mongo").user, "999:999", "mongo runs as the image's mongodb user");
});

test("mongo is a database like mysql and postgres: no fixed address, its data on tmpfs, the shop waits for it", () => {
  const m = svc("mongo");
  assert.equal(netEntry(m, "nordvik")?.ipv4_address, undefined, "mongo takes a dynamic address (not proxied)");
  assert.ok(!m.ports?.length, "mongo publishes nothing");
  assert.ok(m.healthcheck?.test?.length, "mongo has a healthcheck");
  // Healthy means seeded: the check signs in as the shop's own user and counts the members.
  const check = (m.healthcheck?.test ?? []).join(" ");
  assert.match(check, /-u shop\b/, "the healthcheck authenticates as the shop user");
  assert.match(check, /--authenticationDatabase club\b/);
  assert.match(check, /members\.countDocuments\(\) >= 5/, "and proves the five seeded members are there");
  assert.equal((m.healthcheck as { timeout?: string } | undefined)?.timeout, "5s");
  const tmpfs = (m as Service & { tmpfs?: string[] }).tmpfs ?? [];
  for (const dir of ["/tmp", "/data/db", "/data/configdb"]) assert.ok(tmpfs.some((t) => t.split(":")[0] === dir), `${dir} on tmpfs`);
  const dependsOn = (svc("shop") as Service & { depends_on?: Record<string, { condition?: string }> }).depends_on ?? {};
  assert.equal(dependsOn["mysql"]?.condition, "service_healthy", "shop waits for mysql");
  assert.equal(dependsOn["mongo"]?.condition, "service_healthy", "shop waits for mongo (and Reset all restarts it first)");
});

test("every service is read-only, with no new privileges and all capabilities dropped", () => {
  for (const [name, s] of entries) {
    assert.equal(s.read_only, true, `${name} read_only`);
    assert.ok(s.security_opt?.includes("no-new-privileges:true"), `${name} no-new-privileges`);
    assert.ok(caps(s.cap_drop).includes("ALL"), `${name} cap_drop ALL`);
  }
});

test("capabilities are only added where allowed; only the attacker gets NET_RAW/NET_ADMIN", () => {
  for (const [name, s] of entries) {
    const added = caps(s.cap_add);
    if (name === "attacker") {
      assert.deepEqual(added.sort(), ["NET_ADMIN", "NET_RAW"]);
      continue;
    }
    for (const cap of added) assert.ok(ALLOWED_CAP_ADD[name]?.includes(cap), `${name} adds unlisted capability ${cap}`);
  }
});

test("only the resetter mounts the Docker socket or the runtime directories", () => {
  for (const [name, s] of entries) {
    for (const v of s.volumes ?? []) {
      const src = (v.source ?? "").replace(/\/+$/, "");
      const dangerous = src.endsWith("docker.sock") || src === "/var/run" || src === "/run" || src === "/var";
      assert.equal(dangerous, name === "resetter", `${name} mounts ${v.source}`);
    }
  }
  assert.ok(svc("resetter").volumes?.some((v) => v.source === "/var/run/docker.sock"));
});

test("the resetter runs as a non-root user and is scoped to this Compose project", () => {
  const r = svc("resetter");
  assert.ok(r.user && !ROOTISH.test(r.user), `resetter user ${r.user}`);
  assert.equal(r.environment?.["COMPOSE_PROJECT_NAME"], compose.name, "resetter project scope");
  assert.notEqual(r.labels?.["nordvik.resettable"], "true", "the resetter cannot restart itself");
});

test("the attacker is non-root and binds the terminal and keys to its front address, the collector to its nordvik and internet ones", () => {
  const a = svc("attacker");
  assert.equal(a.environment?.["ATTACKER_BIND"], FIXED_IPS["attacker"]!["front"]);
  assert.equal(a.environment?.["COLLECTOR_BIND"], FIXED_IPS["attacker"]!["nordvik"]);
  assert.equal(a.environment?.["COLLECTOR_PUBLIC_BIND"], FIXED_IPS["attacker"]!["internet"]);
  const check = (a.healthcheck?.test ?? []).join(" ");
  assert.match(check, /curl -s -m 3 -o \/dev\/null http:\/\/10\.68\.0\.20:8000\/log\.txt/, "the healthcheck asks the collector");
  assert.match(check, /curl -s -m 3 -o \/dev\/null http:\/\/198\.51\.100\.20:8000\/oob\/health/, "the healthcheck asks the public listener's /oob/ only");
  assert.ok(a.user && !ROOTISH.test(a.user), `attacker user ${a.user}`);
});

test("the hotel Wi-Fi proxy binds to the attacker's nordvik address only, takes the victim only and relays one name", () => {
  const a = svc("attacker");
  assert.equal(a.environment?.["WIFI_BIND"], "10.68.0.20");
  assert.equal(a.environment?.["WIFI_BIND"], FIXED_IPS["attacker"]!["nordvik"]);
  assert.doesNotMatch(String(a.environment?.["WIFI_BIND"]), /^(0\.0\.0\.0|::|\*)?$/, "no wildcard bind");
  // The victim and (A08, R8) the desktop agent at its fixed nordvik address; only the agent's plain-HTTP feed GETs
  // can be swapped, and the agent holds at most 3 of the 8 connections.
  assert.equal(a.environment?.["WIFI_CLIENTS"], `${FIXED_IPS["victim"]!["nordvik"]},10.68.0.22`, "the victim and the agent are the only clients");
  assert.equal(a.environment?.["WIFI_AGENT"], "10.68.0.22", "the agent's fixed nordvik address (R14)");
  assert.equal(a.environment?.["WIFI_UPSTREAM"], "portal.nordvik.example");
  assert.equal(a.environment?.["WIFI_UPSTREAM_IP"], FIXED_IPS["portal"]!["nordvik"], "the name must resolve to the portal's nordvik address");
  // The test-only knobs (port, capture paths, swap folder, upstream ports) are never set in the stack.
  for (const knob of ["WIFI_PORT", "WIFI_CAPTURE", "WIFI_AGENT_CAPTURE", "WIFI_SWAP", "WIFI_UPSTREAM_PORTS"]) assert.equal(a.environment?.[knob], undefined, knob);
  assert.match((a.healthcheck?.test ?? []).join(" "), /nc -z -w 3 10\.68\.0\.20 3128/, "the healthcheck opens the proxy's port");
});

test("the Wi-Fi proxy adds no network, no capability and no published port to the attacker", () => {
  const a = svc("attacker");
  assert.deepEqual(netNames(a).sort(), ["front", "internet", "nordvik"]);
  assert.deepEqual(caps(a.cap_add).sort(), ["NET_ADMIN", "NET_RAW"]);
  assert.ok(!a.ports?.length, "the attacker publishes no port");
});

test("the attacker image copies wifi.py and tools/ read-only and installs John and z3", () => {
  const docker = readFileSync(new URL("../../attacker/Dockerfile", import.meta.url), "utf8");
  assert.match(docker, /^COPY wifi\.py \/opt\/wifi\.py$/m);
  assert.match(docker, /^COPY tools \/opt\/tools$/m);
  assert.match(docker, /chmod 0555 [^\n]*\/opt\/wifi\.py[^\n]*\/opt\/tools/, "wifi.py and tools are not writable");
  assert.match(docker, /chmod 0555 \/opt\/tools\/\*/);
  // Not pinned (Kali's rolling repo drops old versions); test/stack/a02-wifi.test.ts checks what they provide.
  assert.match(docker, /^\s+john python3-z3 \\$/m, "john and python3-z3 are installed");
  assert.doesNotMatch(docker, /hashcat/, "hashcat is not installed (R7)");
  const entry = readFileSync(new URL("../../attacker/entrypoint.sh", import.meta.url), "utf8");
  assert.match(entry, /WIFI_BIND must be set[^\n]*refusing to listen on every interface/, "the entrypoint refuses to start without WIFI_BIND");
  assert.match(entry, /0\.0\.0\.0 \| :: \| "\[::\]" \| "\*"[\s\S]{0,200}WIFI_BIND/, "and refuses a wildcard");
  assert.match(entry, /python3 \/opt\/wifi\.py/);
});

test("the intranet, which runs attacker-chosen commands in its lessons, is bounded: memory, processes and tmpfs sizes", () => {
  const i = svc("intranet") as Service & { tmpfs?: string[] };
  assert.equal(String(i.mem_limit), String(256 * 1024 ** 2), "mem_limit 256m");
  assert.equal(i.pids_limit, 128, "pids_limit 128");
  const tmpfs = i.tmpfs ?? [];
  assert.deepEqual(tmpfs.map((t) => t.split(":")[0]).sort(), ["/tmp", "/var/lock/apache2", "/var/run/apache2"]);
  for (const t of tmpfs) {
    const options = (t.split(":")[1] ?? "").split(",");
    assert.ok(options.includes("size=16m"), `${t}: size=16m`);
    assert.ok(options.some((o) => o.startsWith("mode=")), `${t}: keeps its mode`);
  }
});

test("the victim browser is contained like a target: no ports, the default seccomp profile, no shared memory, bounded", () => {
  const v = svc("victim");
  assert.ok(!v.ports?.length, "victim publishes nothing");
  // Chromium's own sandbox is off (SECURITY.md); the container is the boundary, so nothing may weaken it.
  assert.deepEqual(v.security_opt, ["no-new-privileges:true"], "no seccomp=unconfined, no apparmor override");
  assert.ok(!v.cap_add?.length, "no capabilities");
  assert.equal(v.shm_size, undefined, "no shm_size (Chromium runs with --disable-dev-shm-usage)");
  assert.equal(v.ipc, undefined, "no ipc");
  assert.ok(v.mem_limit, "a memory limit");
  assert.ok(v.pids_limit, "a process limit");
  assert.equal(v.environment?.["VICTIM_LISTEN"], "10.68.0.14:7002");
  assert.equal(v.environment?.["PRESENTER_SOURCE"], FIXED_IPS["presenter"]!["nordvik"], "only the presenter's nordvik address may drive it");
  const tmpfs = (v as Service & { tmpfs?: string[] }).tmpfs ?? [];
  for (const dir of ["/tmp", "/home/node"]) assert.ok(tmpfs.some((t) => t.split(":")[0] === dir), `${dir} on tmpfs`);
  const dependsOn = (v as Service & { depends_on?: Record<string, { condition?: string }> }).depends_on ?? {};
  assert.equal(dependsOn["shop"]?.condition, "service_healthy", "the victim waits for the shop (and Reset all restarts it after)");
  const presenter = svc("presenter").environment ?? {};
  assert.equal(presenter["VICTIM_URL"], "http://10.68.0.14:7002");
});

test("the mail catcher is contained like a target: no ports of its own, nordvik only below .128, bounded, and only the portal may post", () => {
  const m = svc("mail") as Service & { tmpfs?: string[]; depends_on?: Record<string, { condition?: string }> };
  assert.ok(!m.ports?.length, "mail publishes nothing");
  assert.ok(!m.cap_add?.length, "no capabilities");
  assert.equal(m.user, "node");
  assert.equal(m.labels?.["nordvik.resettable"], "true");
  assert.deepEqual(netNames(m), ["nordvik"]);
  const ip = netEntry(m, "nordvik")?.ipv4_address ?? "";
  assert.equal(ip, "10.68.0.15");
  assert.ok(Number(ip.split(".")[3]) < 128, "a fixed address below the dynamic range");
  assert.equal(String(m.mem_limit), String(128 * 1024 ** 2), "mem_limit 128m");
  assert.equal(m.pids_limit, 64, "pids_limit 64");
  assert.ok((m.tmpfs ?? []).some((t) => t.split(":")[0] === "/tmp"), "/tmp on tmpfs");
  assert.equal(m.environment?.["MAIL_LISTEN"], "10.68.0.15:8025");
  assert.equal(m.environment?.["MAIL_SENDERS"], FIXED_IPS["portal"]!["nordvik"], "only the portal's address may post mail");
  assert.match((m.healthcheck?.test ?? []).join(" "), /http:\/\/10\.68\.0\.15:8025\/healthz/, "a healthcheck on /healthz");
  // Published only through the gateway's 8092 (D1, the test above); the service itself has no ports.
  const portal = svc("portal") as Service & { depends_on?: Record<string, { condition?: string }> };
  assert.equal(portal.environment?.["MAIL_URL"], "http://10.68.0.15:8025/api/messages");
  assert.equal(portal.depends_on?.["mail"]?.condition, "service_healthy", "the portal waits for its mail (and a reset restarts mail first)");
});

test("every service on more than one network turns IPv4 forwarding off, so it never routes between them", () => {
  // A multi-homed container with ip_forward on is a pivot: anyone who can add a route through it (the attacker
  // box has NET_ADMIN) reaches the networks behind it without any SSRF. Generic: a future multi-homed service fails too.
  for (const [name, s] of entries) {
    if (netNames(s).length < 2) continue;
    const value = Array.isArray(s.sysctls) ? s.sysctls.find((x) => x.startsWith("net.ipv4.ip_forward="))?.split("=")[1] : s.sysctls?.["net.ipv4.ip_forward"];
    assert.equal(String(value), "0", `${name} (on ${netNames(s).join(", ")}) sets net.ipv4.ip_forward to 0`);
  }
});
