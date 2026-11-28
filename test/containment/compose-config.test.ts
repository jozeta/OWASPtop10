import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);

interface Port { host_ip?: string; target?: number; published?: string }
interface Volume { type?: string; source?: string }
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
  pids_limit?: unknown;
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
};

// Exact network membership per service.
const MEMBERSHIP: Record<string, string[]> = {
  gateway: ["edge", "front", "nordvik"],
  presenter: ["control", "front", "nordvik"],
  attacker: ["front", "nordvik"],
  resetter: ["control"],
  shop: ["nordvik"],
  mysql: ["nordvik"],
  mongo: ["nordvik"],
  portal: ["nordvik"],
  postgres: ["nordvik"],
  intranet: ["nordvik"],
  victim: ["nordvik"],
  mail: ["nordvik"],
};
const FIXED_IPS: Record<string, Record<string, string>> = {
  gateway: { front: "10.67.0.2" },
  presenter: { front: "10.67.0.10", nordvik: "10.68.0.10", control: "10.66.0.10" },
  attacker: { front: "10.67.0.20", nordvik: "10.68.0.20" },
  resetter: { control: "10.66.0.20" },
  shop: { nordvik: "10.68.0.11" },
  portal: { nordvik: "10.68.0.12" },
  intranet: { nordvik: "10.68.0.13" },
  victim: { nordvik: "10.68.0.14" },
  mail: { nordvik: "10.68.0.15" },
};
// What each gateway port proxies to: the service, its network and its port there (S1).
const UPSTREAMS: Record<string, [service: string, net: string, port: number]> = {
  "8080": ["presenter", "front", 8080],
  "8081": ["shop", "nordvik", 3000],
  "8082": ["portal", "nordvik", 3000],
  "8083": ["intranet", "nordvik", 8080],
  "8090": ["attacker", "front", 7681],
  "8091": ["attacker", "nordvik", 8000],
};
const TARGET_PORTS = ["8081", "8082", "8083"];
const SUBNETS: Record<string, string> = { control: "10.66.0.0/24", front: "10.67.0.0/24", nordvik: "10.68.0.0/24" };

// Minimal environment so `compose config` never depends on the developer's shell.
const env = { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "" };
const { stdout } = await run("docker", ["compose", "config", "--format", "json"], { env, maxBuffer: 10_000_000 });
const compose = JSON.parse(stdout) as Compose;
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
});

test("every network a non-gateway service uses is internal (including default)", () => {
  for (const [name, s] of entries) {
    if (name === "gateway") continue;
    for (const n of netNames(s)) assert.equal(compose.networks[n]?.internal, true, `${name} is on non-internal network ${n}`);
  }
  for (const [n, subnet] of Object.entries(SUBNETS)) {
    assert.equal(compose.networks[n]?.internal, true, `${n} internal`);
    assert.equal(compose.networks[n]?.ipam?.config?.[0]?.subnet, subnet, `${n} subnet`);
  }
});

test("internal networks give the host no address on their bridge, so containers can't connect to the host", () => {
  for (const n of Object.keys(SUBNETS)) {
    assert.equal(compose.networks[n]?.driver_opts?.["com.docker.network.bridge.inhibit_ipv4"], "true", `${n} inhibit_ipv4`);
  }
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
  assert.deepEqual(locations.map((l) => l.match).sort(), ["/", "~ ^/(csrf|phish)/"], "8091 has exactly the default and the attacker-pages location");
  const pagesLoc = locations.find((l) => l.match === "~ ^/(csrf|phish)/")!;
  assert.match(pagesLoc.body, /^\s*add_header Content-Security-Policy "frame-ancestors \$presenter_origin" always;\s*proxy_pass http:\/\/10\.68\.0\.20:8000;\s*$/, "attacker pages: presenter-only framing, the collector upstream, nothing else");
  const rootLoc = locations.find((l) => l.match === "/")!;
  assert.doesNotMatch(rootLoc.body, /add_header/, "8091 location / inherits the server's 'none'");
  assert.equal((collector.match(/frame-ancestors \$presenter_origin/g) ?? []).length, 1, "the presenter exception appears once on 8091");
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
  assert.match(stack, /DOCKER_SOCKET_GID=\$\(stat -c %g \/var\/run\/docker\.sock\) docker compose up -d --build --wait/);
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
  const targets = [...nginx.matchAll(/^\s*proxy_pass\s+([^;]+);/gm)].map((m) => m[1]!);
  // One proxy_pass per server block, except 8091's second one (its attacker-pages location, same upstream).
  assert.equal(targets.length, Object.keys(UPSTREAMS).length + 1, "one proxy_pass per server block, two on 8091");
  for (const port of Object.keys(UPSTREAMS)) {
    const count = (serverBlock(port)?.match(/proxy_pass\s/g) ?? []).length;
    assert.equal(count, port === "8091" ? 2 : 1, `${port} proxy_pass count`);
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

test("every base image is pinned by digest (S4)", () => {
  const pinned = /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/;
  for (const [name, s] of entries) if (s.image) assert.match(s.image, pinned, `${name} image ${s.image}`);
  const root = new URL("../../", import.meta.url);
  for (const dir of ["presenter", "resetter", "attacker", "targets/shop", "targets/portal", "targets/intranet", "victim", "mail"]) {
    const file = readFileSync(new URL(`${dir}/Dockerfile`, root), "utf8");
    const froms = [...file.matchAll(/^FROM\s+(\S+)/gm)].map((m) => m[1]!).filter((f) => f !== "manifests");
    assert.ok(froms.length > 0, `${dir} has a FROM`);
    for (const f of froms) assert.match(f, pinned, `${dir}/Dockerfile FROM ${f}`);
  }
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

test("no service escapes its sandbox: no host/shared namespaces, privileged mode or devices", () => {
  for (const [name, s] of entries) {
    assert.notEqual(s.privileged, true, `${name} privileged`);
    assert.equal(s.network_mode, undefined, `${name} network_mode`);
    for (const key of ["pid", "ipc", "uts"] as const) assert.equal(s[key], undefined, `${name} ${key}=${s[key]}`);
    assert.ok(!s.devices?.length, `${name} devices`);
  }
});

test("every resettable service is locked down and only on nordvik", () => {
  const resettable = entries.filter(([, s]) => s.labels?.["nordvik.resettable"] === "true").map(([n]) => n);
  assert.deepEqual(resettable.sort(), Object.keys(ALLOWED_CAP_ADD).sort(), "the resettable set is the target set");
  for (const name of resettable) assert.deepEqual(netNames(svc(name)), ["nordvik"], `${name} networks`);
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

test("the attacker is non-root and binds the terminal and keys to its front address, the collector to its nordvik one", () => {
  const a = svc("attacker");
  assert.equal(a.environment?.["ATTACKER_BIND"], FIXED_IPS["attacker"]!["front"]);
  assert.equal(a.environment?.["COLLECTOR_BIND"], FIXED_IPS["attacker"]!["nordvik"]);
  const check = (a.healthcheck?.test ?? []).join(" ");
  assert.match(check, /curl -s -m 3 -o \/dev\/null http:\/\/10\.68\.0\.20:8000\/log\.txt/, "the healthcheck asks the collector");
  assert.ok(a.user && !ROOTISH.test(a.user), `attacker user ${a.user}`);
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

test("the mail catcher is contained like a target: no ports, nordvik only below .128, bounded, and only the portal may post", () => {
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
  // Not proxied: no gateway server block reaches it.
  assert.doesNotMatch(nginx, /10\.68\.0\.15/, "the gateway does not proxy to the mail catcher");
  const portal = svc("portal") as Service & { depends_on?: Record<string, { condition?: string }> };
  assert.equal(portal.environment?.["MAIL_URL"], "http://10.68.0.15:8025/api/messages");
  assert.equal(portal.depends_on?.["mail"]?.condition, "service_healthy", "the portal waits for its mail (and a reset restarts mail first)");
});
