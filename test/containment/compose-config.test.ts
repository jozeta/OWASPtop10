import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

interface Port { host_ip?: string; target?: number; published?: string }
interface Volume { type?: string; source?: string }
interface Service {
  ports?: Port[];
  read_only?: boolean;
  security_opt?: string[];
  cap_drop?: string[];
  cap_add?: string[];
  labels?: Record<string, string>;
  networks?: Record<string, { ipv4_address?: string } | null> | string[];
  volumes?: Volume[];
}
interface Compose {
  services: Record<string, Service>;
  networks: Record<string, { internal?: boolean; ipam?: { config?: { subnet?: string }[] } }>;
}

// Capabilities a contained target may add back after `cap_drop: [ALL]`. Empty by default.
// Extend an entry only with a comment saying why (e.g. "mysql: CHOWN/SETUID to drop to the mysql user").
const ALLOWED_CAP_ADD: Record<string, string[]> = {
  shop: [],
  mysql: [],
  portal: [],
  postgres: [],
  intranet: [],
};

const TARGETS = Object.keys(ALLOWED_CAP_ADD);

// Dummy values so `compose config` never depends on the developer's environment.
const env = { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "" };
const { stdout } = await run("docker", ["compose", "config", "--format", "json"], { env, maxBuffer: 10_000_000 });
const compose = JSON.parse(stdout) as Compose;

const svc = (name: string): Service => {
  const s = compose.services[name];
  assert.ok(s, `service ${name} exists`);
  return s;
};
const netNames = (s: Service): string[] => (Array.isArray(s.networks) ? s.networks : Object.keys(s.networks ?? {})).sort();
const netEntry = (s: Service, net: string) => (Array.isArray(s.networks) ? null : (s.networks ?? {})[net]);

test("all expected services exist", () => {
  for (const name of ["gateway", "presenter", "shop", "mysql", "portal", "postgres", "intranet", "attacker", "resetter"]) svc(name);
});

test("only the gateway publishes ports, and only on 127.0.0.1", () => {
  for (const [name, s] of Object.entries(compose.services)) {
    if (!s.ports?.length) continue;
    assert.equal(name, "gateway", `${name} must not publish ports`);
    for (const p of s.ports) assert.equal(p.host_ip, "127.0.0.1", `gateway port ${p.published} bound to ${p.host_ip}`);
  }
  assert.ok(svc("gateway").ports?.length, "gateway publishes ports");
});

test("nordvik and control networks are internal; control has the fixed subnet", () => {
  assert.equal(compose.networks["nordvik"]?.internal, true);
  assert.equal(compose.networks["control"]?.internal, true);
  assert.equal(compose.networks["control"]?.ipam?.config?.[0]?.subnet, "10.66.0.0/24");
});

test("only the gateway is on the edge network", () => {
  for (const [name, s] of Object.entries(compose.services)) {
    assert.equal(netNames(s).includes("edge"), name === "gateway", `${name} edge membership`);
  }
  assert.notEqual(compose.networks["edge"]?.internal, true, "edge is the only non-internal network");
});

test("targets and databases are locked down and only on nordvik", () => {
  for (const name of TARGETS) {
    const s = svc(name);
    assert.equal(s.read_only, true, `${name} read_only`);
    assert.ok(s.security_opt?.includes("no-new-privileges:true"), `${name} no-new-privileges`);
    assert.ok(s.cap_drop?.includes("ALL"), `${name} cap_drop ALL`);
    for (const cap of s.cap_add ?? []) assert.ok(ALLOWED_CAP_ADD[name]?.includes(cap), `${name} adds unlisted capability ${cap}`);
    assert.equal(s.labels?.["nordvik.resettable"], "true", `${name} resettable label`);
    assert.deepEqual(netNames(s), ["nordvik"], `${name} networks`);
  }
});

test("only the resetter mounts the Docker socket, and it is only on control", () => {
  for (const [name, s] of Object.entries(compose.services)) {
    const hasSocket = (s.volumes ?? []).some((v) => v.source === "/var/run/docker.sock");
    assert.equal(hasSocket, name === "resetter", `${name} docker.sock mount`);
  }
  assert.deepEqual(netNames(svc("resetter")), ["control"]);
});

test("only the attacker has NET_RAW or NET_ADMIN", () => {
  for (const [name, s] of Object.entries(compose.services)) {
    const raw = (s.cap_add ?? []).some((c) => c === "NET_RAW" || c === "NET_ADMIN");
    assert.equal(raw, name === "attacker", `${name} raw-network capabilities`);
  }
});

test("attacker and resetter hold their fixed addresses on control", () => {
  assert.equal(netEntry(svc("attacker"), "control")?.ipv4_address, "10.66.0.10");
  assert.equal(netEntry(svc("resetter"), "control")?.ipv4_address, "10.66.0.20");
});

test("gateway and presenter are read-only", () => {
  assert.equal(svc("gateway").read_only, true);
  assert.equal(svc("presenter").read_only, true);
});
