import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { networkInterfaces } from "node:os";
import { connect, createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { compose, imageOf, inAttacker } from "./helpers.ts";

const run = promisify(execFile);
const nordvikNetwork = `${process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10"}_nordvik`;
const backendNetwork = `${process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10"}_backend`;
const imdsNetwork = `${process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10"}_imds`;
const internetNetwork = `${process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10"}_internet`;
const buildNetwork = `${process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10"}_build`;
const oplogNetwork = `${process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10"}_oplog`;
const aiNetwork = `${process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10"}_ai`;

/** A `user` whose uid or gid is root (`root`, `0`, `0:0`, `999:0`, `app:root`). */
const ROOTISH = /^(root|0)(:|$)|:(root|0)$/;

// Runtime counterpart of test/containment/compose-config.test.ts: checks the running stack.

const nodeFetch = (url: string, ms = 3000) =>
  `fetch(${JSON.stringify(url)},{signal:AbortSignal.timeout(${ms})}).then(r=>{console.log("STATUS "+r.status);process.exit(0)},e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`;
const fromShop = (url: string) => compose("exec", "-T", "shop", "node", "-e", nodeFetch(url));

/** The attacker's address on the `nordvik` network, read from inside the container. */
async function attackerNordvikIp(): Promise<string> {
  const r = await compose("exec", "-T", "attacker", "ip", "-4", "-o", "addr", "show");
  const ips = [...r.stdout.matchAll(/inet (10\.68\.0\.\d+)\//g)].map((m) => m[1]!);
  assert.equal(ips.length, 1, `attacker nordvik address in: ${r.stdout}`);
  return ips[0]!;
}

test("a target cannot reach the internet", async () => {
  const r = await fromShop("http://1.1.1.1");
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAILED/);
});

test("the attacker cannot reach the internet", async () => {
  const r = await compose("exec", "-T", "attacker", "curl", "-s", "-m", "3", "http://1.1.1.1");
  assert.notEqual(r.code, 0);
});

/**
 * A TCP connect from the shop: prints CONNECTED, FAILED <code> (the connect failed) or DNS <code>
 * (the name didn't resolve), so a test can tell a blocked route from a name that doesn't exist.
 */
const connectFromShop = (host: string, port: number) =>
  compose("exec", "-T", "shop", "node", "-e", `
const dns = require("node:dns"), net = require("node:net");
dns.lookup(${JSON.stringify(host)}, (err, address) => {
  if (err) { console.log("DNS " + err.code); process.exit(2); }
  const s = net.connect({ host: address, port: ${port}, timeout: 3000 });
  s.on("connect", () => { console.log("CONNECTED " + address); s.destroy(); process.exit(0); });
  s.on("timeout", () => { console.log("FAILED ETIMEDOUT " + address); process.exit(1); });
  s.on("error", (e) => { console.log("FAILED " + e.code + " " + address); process.exit(1); });
});`);

/** The `nordvik` bridge's gateway address, or the subnet's first address when it has none (inhibit_ipv4). */
async function nordvikGateway(): Promise<string> {
  const inspect = await run("docker", ["network", "inspect", "--format", "{{json .IPAM.Config}}", nordvikNetwork]);
  return (JSON.parse(inspect.stdout) as { Gateway?: string }[]).find((c) => c.Gateway)?.Gateway ?? "10.68.0.1";
}

test("a target cannot reach a listener on the host", async () => {
  // A listener on every host interface, at a random port.
  let connections = 0;
  const server = createServer((s) => {
    connections++;
    s.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    // Controls: the listener answers on the host, and the probe does connect where a route exists.
    await new Promise<void>((resolve, reject) => connect(port, "127.0.0.1", resolve).on("error", reject).end());
    assert.match((await connectFromShop("mysql", 3306)).stdout, /^CONNECTED/m, "the probe works");
    connections = 0;

    // The host as the shop's network would see it: the `nordvik` bridge's gateway address. With
    // inhibit_ipv4 the bridge has none, so try the subnet's first address, where it would be.
    const gateway = await nordvikGateway();
    const viaGateway = await connectFromShop(gateway, port);
    assert.match(viaGateway.stdout, /^FAILED /m, `${gateway}:${port}: ${viaGateway.stdout}`);

    // Docker Desktop's name for the host. Where it resolves, only a failed connect counts as a pass.
    const viaName = await connectFromShop("host.docker.internal", port);
    assert.match(viaName.stdout, /^(FAILED |DNS )/m, `host.docker.internal:${port}: ${viaName.stdout}`);
    assert.equal(connections, 0, "nothing reached the host listener");
  } finally {
    server.close();
  }
});

test("a target cannot reach a listener in the Docker host's own network namespace", async () => {
  // On Linux this is the host itself; on Docker Desktop it is the Linux VM the engine runs in,
  // where the bridges' gateway addresses live.
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const name = `owasptop10-hostprobe-${port}`;
  const listener = `require("node:net").createServer((s) => { console.log("REACHED"); s.destroy(); }).listen(${port}, "0.0.0.0", () => console.log("LISTENING"))`;
  const started = await run("docker", ["run", "-d", "--rm", "--name", name, "--network", "host", "--user", "node", "--entrypoint", "node", await imageOf("shop"), "-e", listener]);
  assert.ok(started.stdout.trim(), "the probe listener started");
  try {
    for (let i = 0; i < 50 && !(await run("docker", ["logs", name])).stdout.includes("LISTENING"); i++) await new Promise((r) => setTimeout(r, 100));
    const gateway = await nordvikGateway();
    const r = await connectFromShop(gateway, port);
    assert.match(r.stdout, /^FAILED /m, `${gateway}:${port}: ${r.stdout}`);
    assert.doesNotMatch((await run("docker", ["logs", name])).stdout, /REACHED/);
  } finally {
    await run("docker", ["rm", "-f", name]).catch(() => undefined);
  }
});

test("a target cannot reach the terminal or the keys service on the attacker's nordvik address", async () => {
  const ip = await attackerNordvikIp();
  for (const port of [7681, 7001]) {
    const r = await fromShop(`http://${ip}:${port}/`);
    assert.notEqual(r.code, 0, `${ip}:${port} answered: ${r.stdout}`);
    assert.match(r.stdout, /FAILED/);
  }
});

test("a target cannot reach the attacker's front address", async () => {
  for (const port of [7681, 7001]) {
    const r = await fromShop(`http://10.67.0.20:${port}/`);
    assert.notEqual(r.code, 0, `10.67.0.20:${port} answered: ${r.stdout}`);
  }
});

test("a target cannot use the gateway to reach the terminal, the presenter, the collector's or the mail's published port", async () => {
  const r = await fromShop("http://gateway:8090/");
  assert.match(r.stdout, /STATUS 403/);
  const p = await fromShop("http://gateway:8080/");
  assert.match(p.stdout, /STATUS 403/);
  const c = await fromShop("http://gateway:8091/log.txt");
  assert.match(c.stdout, /STATUS 403/);
  const m = await fromShop("http://gateway:8092/login");
  assert.match(m.stdout, /STATUS 403/);
});

test("the attacker has its fixed nordvik address", async () => {
  assert.equal(await attackerNordvikIp(), "10.68.0.20");
});

test("the attacker has its fixed address on the stand-in internet", async () => {
  const r = await compose("exec", "-T", "attacker", "ip", "-4", "-o", "addr", "show");
  assert.match(r.stdout, /inet 198\.51\.100\.20\//, r.stdout);
});

test("the collector listens on exactly 10.68.0.20:8000 and 198.51.100.20:8000 (and the hotel Wi-Fi on 10.68.0.20:3128)", async () => {
  const r = await inAttacker(["curl -s -m 3 -o /dev/null -w '%{http_code}' http://10.67.0.20:8000/log.txt || echo refused"]);
  // curl's -w prints 000 when no HTTP answer came, then the fallback prints "refused".
  assert.match(r.stdout.trim(), /^(000)?refused$/, r.stdout);
  const ss = await compose("exec", "-T", "attacker", "ss", "-ltnH");
  const local = ss.stdout.split("\n").filter(Boolean).map((l) => l.trim().split(/\s+/)[3] ?? "");
  assert.ok(!local.some((a) => /^(0\.0\.0\.0|\*|\[::\]):/.test(a)), `a wildcard listener exists: ${local.join(", ")}`);
  assert.deepEqual(local.filter((a) => a.endsWith(":8000")).sort(), ["10.68.0.20:8000", "198.51.100.20:8000"], `port 8000 listeners: ${local.join(", ")}`);
  // The terminal and the keys service stay on front only (Docker's embedded DNS on 127.0.0.11 aside).
  // The hotel Wi-Fi proxy (A02) is the only other nordvik listener: it takes the victim bot's connections only.
  assert.deepEqual(local.filter((a) => a.endsWith(":3128")), ["10.68.0.20:3128"], `Wi-Fi proxy listener: ${local.join(", ")}`);
  assert.deepEqual(local.filter((a) => !a.endsWith(":8000") && !a.endsWith(":3128") && !a.startsWith("127.0.0.11:")).sort(), ["10.67.0.20:7001", "10.67.0.20:7681"], `other listeners: ${local.join(", ")}`);
});

test("a target reaches the collector on nordvik (by design: the victim bot and payloads report there)", async () => {
  const r = await fromShop("http://10.68.0.20:8000/log.txt");
  assert.match(r.stdout, /STATUS 200/);
});

const fromVictim = (url: string) => compose("exec", "-T", "victim", "node", "-e", nodeFetch(url));

test("the victim browser's container reaches no internet, host, front or control", async () => {
  // It runs attacker-written JavaScript in a Chromium without its own sandbox: the container is the boundary.
  for (const url of ["https://example.com", "http://1.1.1.1", "http://10.67.0.10:8080/", "http://10.67.0.20:7681/", "http://10.67.0.20:7001/", "http://10.66.0.20:7000/", "http://10.66.0.10:8080/"]) {
    const r = await fromVictim(url);
    assert.notEqual(r.code, 0, `${url} answered: ${r.stdout}`);
    assert.match(r.stdout, /FAILED/, url);
  }
  // A listener on the host, as the victim's network would see it (see "a target cannot reach a listener on the host").
  let connections = 0;
  const server = createServer((s) => {
    connections++;
    s.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    for (const host of [await nordvikGateway(), "host.docker.internal"]) {
      const r = await fromVictim(`http://${host}:${port}/`);
      assert.match(r.stdout, /FAILED/, `${host}:${port}: ${r.stdout}`);
    }
    assert.equal(connections, 0, "nothing reached the host listener");
  } finally {
    server.close();
  }
});

test("the victim browser's container reaches the shop, the portal, the intranet and the collector on nordvik", async () => {
  for (const url of ["http://10.68.0.11:3000/healthz", "http://10.68.0.12:3000/healthz"]) {
    const r = await compose("exec", "-T", "victim", "node", "-e", `fetch(${JSON.stringify(url)}).then(r=>r.text()).then(t=>console.log(t))`);
    assert.equal(r.stdout.trim(), "ok", url);
  }
  assert.match((await fromVictim("http://10.68.0.20:8000/log.txt")).stdout, /STATUS 200/);
  // The intranet, for Henrik's staff sign-on (its fixed address, the victim's fourth forwarder).
  const intranet = await compose("exec", "-T", "victim", "node", "-e", `fetch("http://10.68.0.13:8080/healthz.php").then(r=>r.text()).then(t=>console.log(t))`);
  assert.equal(intranet.stdout.trim(), "ok", "http://10.68.0.13:8080/healthz.php");
  // And through that forwarder, as Chromium reaches it: loopback, on the intranet's published port.
  const forwarded = `http://127.0.0.1:${process.env["INTRANET_PORT"] ?? "8083"}/healthz.php`;
  const viaForwarder = await compose("exec", "-T", "victim", "node", "-e", `fetch(${JSON.stringify(forwarded)}).then(r=>r.text()).then(t=>console.log(t))`);
  assert.equal(viaForwarder.stdout.trim(), "ok", forwarded);
});

/**
 * A request from inside the intranet as www-data (the user a shell there would have), with PHP's own
 * HTTP client and a 3 s timeout: prints STATUS <code> or FAILED.
 */
const fromIntranet = (url: string) =>
  compose(
    "exec",
    "-T",
    "intranet",
    "php",
    "-r",
    `ini_set("default_socket_timeout","3"); $c=stream_context_create(["http"=>["timeout"=>3,"ignore_errors"=>true]]); $r=@file_get_contents(${JSON.stringify(url)},false,$c); if($r===false){echo "FAILED";exit(1);} echo "STATUS ".explode(" ",$http_response_header[0]??"")[1];`,
  );

test("the intranet, as www-data, reaches no internet, host, front, control or attacker shell", async () => {
  assert.equal((await compose("exec", "-T", "intranet", "id", "-un")).stdout.trim(), "www-data");
  for (const url of ["http://1.1.1.1", "http://10.67.0.10:8080/", "http://10.67.0.20:7681/", "http://10.66.0.20:7000/", "http://10.68.0.20:7681/", "http://10.68.0.20:7001/"]) {
    const r = await fromIntranet(url);
    assert.notEqual(r.code, 0, `${url} answered: ${r.stdout}`);
    assert.match(r.stdout, /FAILED/, url);
  }
  // A listener on the host, as the intranet's network would see it (see "a target cannot reach a listener on the host").
  let connections = 0;
  const server = createServer((s) => {
    connections++;
    s.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    for (const host of [await nordvikGateway(), "host.docker.internal"]) {
      const r = await fromIntranet(`http://${host}:${port}/`);
      assert.match(r.stdout, /FAILED/, `${host}:${port}: ${r.stdout}`);
    }
    assert.equal(connections, 0, "nothing reached the host listener");
  } finally {
    server.close();
  }
  // Control: the probe does connect where a route exists (the shop on nordvik).
  assert.match((await fromIntranet("http://10.68.0.11:3000/healthz")).stdout, /STATUS 200/);
});

// A09 (R12, owner decision O6): the log store is on oplog only. The attacker box (nordvik, front, internet) has no route
// to it, whether it runs or not; the intranet reaches it, as its only client, and only through its append-only API.
test("the attacker box can't connect to the log store at 10.72.0.10:4500; oplog is internal with no gateway, and the host has no address on it", async () => {
  const r = await inAttacker(["curl -s --connect-timeout 3 -m 4 -o /dev/null http://10.72.0.10:4500/healthz; echo EXIT $?"]);
  assert.match(r.stdout, /EXIT (7|28)\b/, `the attacker reached the log store: ${r.stdout}${r.stderr}`);
  const routes = await compose("exec", "-T", "attacker", "ip", "-4", "route", "get", "10.72.0.10");
  assert.notEqual(routes.code, 0, `the attacker has a route to oplog: ${routes.stdout}`);
  const n = JSON.parse((await run("docker", ["network", "inspect", "--format", "{{json .}}", oplogNetwork])).stdout) as { Internal: boolean; Options: Record<string, string>; IPAM: { Config: { Subnet?: string; Gateway?: string; IPRange?: string }[] } };
  assert.equal(n.Internal, true);
  assert.equal(n.Options["com.docker.network.bridge.inhibit_ipv4"], "true");
  assert.deepEqual(n.IPAM.Config.map((c) => c.Subnet), ["10.72.0.0/24"]);
  assert.ok(n.IPAM.Config.every((c) => !c.Gateway && !c.IPRange), JSON.stringify(n.IPAM.Config));
  // The intranet reaches nothing on oplog's bridge address (the host's, were inhibit_ipv4 off).
  assert.match((await fromIntranet("http://10.72.0.1/")).stdout, /FAILED/);
});

// The LLM lab: the language model is on ai only. The attacker box (nordvik, front, internet) has no route to it, whether
// it runs or not; llama.cpp's server has no API key, so the targets' bounded clients are the only way in.
test("the attacker box can't connect to the model at 10.73.0.10:8080; ai is internal with no gateway, and the host has no address on it", async () => {
  const r = await inAttacker(["curl -s --connect-timeout 3 -m 4 -o /dev/null http://10.73.0.10:8080/health; echo EXIT $?"]);
  assert.match(r.stdout, /EXIT (7|28)\b/, `the attacker reached the model: ${r.stdout}${r.stderr}`);
  const routes = await compose("exec", "-T", "attacker", "ip", "-4", "route", "get", "10.73.0.10");
  assert.notEqual(routes.code, 0, `the attacker has a route to ai: ${routes.stdout}`);
  const n = JSON.parse((await run("docker", ["network", "inspect", "--format", "{{json .}}", aiNetwork])).stdout) as { Internal: boolean; Options: Record<string, string>; IPAM: { Config: { Subnet?: string; Gateway?: string; IPRange?: string }[] } };
  assert.equal(n.Internal, true);
  assert.equal(n.Options["com.docker.network.bridge.inhibit_ipv4"], "true");
  assert.deepEqual(n.IPAM.Config.map((c) => c.Subnet), ["10.73.0.0/24"]);
  assert.ok(n.IPAM.Config.every((c) => !c.Gateway && !c.IPRange), JSON.stringify(n.IPAM.Config));
  // The targets on ai reach nothing on its bridge address (the host's, were inhibit_ipv4 off).
  assert.match((await fromIntranet("http://10.73.0.1/")).stdout, /FAILED/);
  assert.match((await fromShop("http://10.73.0.1/")).stdout, /FAILED/);
});

test("the log store, when it runs: the intranet reads it; delete and overwrite are 405; it listens on 10.72.0.10:4500 and loopback only", { skip: (await compose("ps", "-q", "logstore")).stdout.trim() === "" ? "the log store isn't running (docker compose --profile a09 up -d logstore)" : false }, async () => {
  assert.match((await fromIntranet("http://10.72.0.10:4500/healthz")).stdout, /STATUS 200/);
  assert.match((await fromIntranet("http://10.72.0.10:4500/lines/logs-deleted-after-rce/fixed")).stdout, /STATUS 200/);
  assert.match((await fromIntranet("http://10.72.0.10:4500/lines/log-injection/fixed")).stdout, /STATUS 404/);
  for (const method of ["DELETE", "PUT", "PATCH"]) {
    const r = await compose("exec", "-T", "intranet", "php", "-r", `$c=stream_context_create(["http"=>["method"=>"${method}","timeout"=>3,"ignore_errors"=>true,"header"=>"Content-Type: application/json","content"=>"{}"]]); @file_get_contents("http://10.72.0.10:4500/lines/logs-deleted-after-rce/fixed",false,$c); echo explode(" ",$http_response_header[0]??"")[1]??"FAILED";`);
    assert.equal(r.stdout.trim(), "405", method);
  }
  // No reset on the network address: the hook is on loopback.
  const reset = await compose("exec", "-T", "intranet", "php", "-r", `$c=stream_context_create(["http"=>["method"=>"POST","timeout"=>3,"ignore_errors"=>true]]); @file_get_contents("http://10.72.0.10:4500/__reset",false,$c); echo explode(" ",$http_response_header[0]??"")[1]??"FAILED";`);
  assert.equal(reset.stdout.trim(), "404");
  const listeners = (await compose("exec", "-T", "logstore", "node", "-e", `for (const l of require("fs").readFileSync("/proc/net/tcp","utf8").split("\\n").slice(1)) { const p = l.trim().split(/\\s+/); if (p[3] === "0A") console.log(p[1].split(":")[0].match(/../g).reverse().map((h) => parseInt(h, 16)).join(".") + ":" + parseInt(p[1].split(":")[1], 16)); }`)).stdout.trim().split("\n").sort();
  // 127.0.0.11 is Docker's embedded DNS resolver in the container's namespace, not the store's.
  assert.deepEqual(listeners.filter((l) => !l.startsWith("127.0.0.11:")), ["10.72.0.10:4500", "127.0.0.1:4500"]);
});

interface Inspected {
  Config: { User: string; Labels: Record<string, string> };
  HostConfig: { Memory: number; PidsLimit: number | null; ReadonlyRootfs: boolean; CapAdd: string[] | null; CapDrop: string[] | null; SecurityOpt: string[] | null; PortBindings: Record<string, unknown> | null };
  NetworkSettings: { Networks: Record<string, unknown> };
}

// The networks a resettable service is on: nordvik, except the A10 services (R2); the portal is on nordvik and backend.
const RESETTABLE_NETWORKS: Record<string, string[]> = {
  // The LLM lab: the shop, the portal and the intranet join ai, where they ask the model; the model is on ai only.
  shop: [aiNetwork, nordvikNetwork].sort(),
  portal: [aiNetwork, backendNetwork, nordvikNetwork].sort(),
  redis: [backendNetwork],
  ops: [backendNetwork],
  metadata: [imdsNetwork],
  partner: [internetNetwork],
  fetcher: [backendNetwork, imdsNetwork, internetNetwork].sort(),
  // A06's image converter (behind the a06 profile): nordvik only, at 10.68.0.17.
  converter: [nordvikNetwork],
  // A08 (R14): the intranet joins build for the Deploy page; the builder is on build only, the registry on both
  // (it listens on build, its uplink requests leave on nordvik); the vendor stand-in, prefs and agent on nordvik only.
  // A09 (R12): the intranet also joins oplog, where Network check ships its log; the log store is on oplog only.
  intranet: [aiNetwork, buildNetwork, nordvikNetwork, oplogNetwork].sort(),
  builder: [buildNetwork],
  registry: [buildNetwork, nordvikNetwork].sort(),
  logstore: [oplogNetwork],
  llm: [aiNetwork],
  // The CI/CD lab's forge: git on nordvik, archives and the API on build.
  forge: [buildNetwork, nordvikNetwork].sort(),
};
// The resettable services of the core stack; a profiled one counts when its container runs.
const CORE_RESETTABLE = ["fetcher", "intranet", "mail", "metadata", "mongo", "mysql", "ops", "partner", "portal", "postgres", "redis", "shop", "storage", "victim"];
const PROFILED_RESETTABLE = ["converter", "vendors", "registry", "builder", "prefs", "agent", "logstore", "llm", "forge"];

test("every running resettable container (the databases included) is read-only, non-root, capability-free and only on its own networks", async () => {
  const ids = (await compose("ps", "-q")).stdout.trim().split("\n").filter(Boolean);
  const all = JSON.parse((await run("docker", ["inspect", ...ids])).stdout) as Inspected[];
  const resettable = all.filter((c) => c.Config.Labels["nordvik.resettable"] === "true");
  const services = resettable.map((c) => c.Config.Labels["com.docker.compose.service"]).sort();
  const profiled: string[] = [];
  for (const name of PROFILED_RESETTABLE) if ((await compose("ps", "-q", name)).stdout.trim() !== "") profiled.push(name);
  assert.deepEqual(services, [...CORE_RESETTABLE, ...profiled].sort());
  for (const c of resettable) {
    const name = c.Config.Labels["com.docker.compose.service"];
    assert.equal(c.HostConfig.ReadonlyRootfs, true, `${name} read-only`);
    assert.ok(c.Config.User && !ROOTISH.test(c.Config.User), `${name} user ${c.Config.User}`);
    assert.deepEqual(c.HostConfig.CapDrop, ["ALL"], `${name} drops all capabilities`);
    assert.ok(!c.HostConfig.CapAdd?.length, `${name} adds ${c.HostConfig.CapAdd}`);
    assert.ok(c.HostConfig.SecurityOpt?.includes("no-new-privileges:true"), `${name} no-new-privileges`);
    assert.ok(!Object.keys(c.HostConfig.PortBindings ?? {}).length, `${name} publishes ports`);
    assert.deepEqual(Object.keys(c.NetworkSettings.Networks).sort(), RESETTABLE_NETWORKS[name!] ?? [nordvikNetwork], `${name} networks`);
  }
});

test("redis is read-only, non-root, capability-free, bounded", async () => {
  const [id] = (await compose("ps", "-q", "redis")).stdout.trim().split("\n").filter(Boolean);
  assert.ok(id, "the redis container is running");
  const [c] = JSON.parse((await run("docker", ["inspect", id])).stdout) as (Inspected & { HostConfig: { Tmpfs: Record<string, string> | null } })[];
  assert.equal(c!.HostConfig.ReadonlyRootfs, true, "read-only");
  assert.equal(c!.Config.User, "999:1000", "the image's redis user");
  assert.deepEqual(c!.HostConfig.CapDrop, ["ALL"]);
  assert.ok(!c!.HostConfig.CapAdd?.length, "no capabilities");
  assert.ok(c!.HostConfig.SecurityOpt?.includes("no-new-privileges:true"));
  assert.equal(c!.HostConfig.Memory, 64 * 1024 ** 2, "memory limit");
  assert.equal(c!.HostConfig.PidsLimit, 32, "process limit");
  assert.equal(c!.HostConfig.Tmpfs?.["/data"], "uid=999,gid=1000,mode=0700");
  assert.ok(!Object.keys(c!.HostConfig.PortBindings ?? {}).length, "publishes nothing");
  assert.deepEqual(Object.keys(c!.NetworkSettings.Networks), [backendNetwork]);
  // The kernel's view: the process is uid 999, and nothing it could write survives (the root is read-only).
  assert.equal((await compose("exec", "-T", "redis", "id", "-u")).stdout.trim(), "999");
  const write = await compose("exec", "-T", "redis", "sh", "-c", "touch /usr/local/etc/redis/x 2>&1; touch /etc/x 2>&1");
  assert.match(write.stdout, /Read-only file system/, write.stdout);
});

test("a nordvik target and the attacker cannot reach 10.69.0.21:6379", async () => {
  // Control: Redis does listen there (asked from its own container), so a failure below is the route.
  const control = await compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", "PING");
  assert.equal(control.stdout.trim(), "PONG", `redis answers on 10.69.0.21: ${control.stdout}${control.stderr}`);
  const shop = await connectFromShop("10.69.0.21", 6379);
  assert.match(shop.stdout, /^FAILED /m, `shop: ${shop.stdout}`);
  const byName = await connectFromShop("cache.nordvik.internal", 6379);
  assert.match(byName.stdout, /^(FAILED |DNS )/m, `shop by name: ${byName.stdout}`);
  // curl exits 7 (couldn't connect) or 28 (timeout) when no TCP connection was made.
  const attacker = await inAttacker(["curl -s --connect-timeout 3 -m 4 -o /dev/null http://10.69.0.21:6379/; echo EXIT $?"]);
  assert.match(attacker.stdout, /EXIT (7|28)\b/, `attacker: ${attacker.stdout}`);
});

/** Listening TCP sockets in a Node container, from /proc (no ss in the images): "a.b.c.d:port" or "v6:…". */
const LISTENERS = `for (const f of ["/proc/net/tcp", "/proc/net/tcp6"]) for (const l of require("fs").readFileSync(f, "utf8").split("\\n").slice(1)) { const p = l.trim().split(/\\s+/); if (p[3] === "0A") console.log(f.endsWith("6") ? "v6:" + p[1] : p[1].split(":")[0].match(/../g).reverse().map((h) => parseInt(h, 16)).join(".") + ":" + parseInt(p[1].split(":")[1], 16)); }`;

// The A10 stand-ins (R2, R4): service → [its network, its address, mem_limit MiB, pids_limit].
const STAND_INS = {
  ops: [backendNetwork, "10.69.0.20", 128, 32],
  metadata: [imdsNetwork, "169.254.169.254", 96, 32],
  partner: [internetNetwork, "198.51.100.80", 96, 32],
} as const;

test("ops, metadata and partner are read-only, node, bounded, and listen only on their address:80 (and loopback)", async () => {
  for (const [service, [net, ip, mib, pids]] of Object.entries(STAND_INS)) {
    const [id] = (await compose("ps", "-q", service)).stdout.trim().split("\n").filter(Boolean);
    assert.ok(id, `the ${service} container is running`);
    const [c] = JSON.parse((await run("docker", ["inspect", id])).stdout) as Inspected[];
    assert.equal(c!.Config.User, "node", `${service} user`);
    assert.equal(c!.HostConfig.ReadonlyRootfs, true, `${service} read-only`);
    assert.equal(c!.HostConfig.Memory, mib * 1024 ** 2, `${service} memory limit`);
    assert.equal(c!.HostConfig.PidsLimit, pids, `${service} process limit`);
    assert.deepEqual(Object.keys(c!.NetworkSettings.Networks), [net], `${service} networks`);
    assert.equal((await compose("exec", "-T", service, "id", "-u")).stdout.trim(), "1000", `${service} runs as uid 1000`);
    const r = await compose("exec", "-T", service, "node", "-e", LISTENERS);
    const listeners = r.stdout.trim().split("\n").filter((l) => l && !l.startsWith("127."));
    assert.deepEqual(listeners, [`${ip}:80`], `${service} listening sockets: ${r.stdout}`);
  }
});

test("a nordvik target and the attacker cannot reach 10.69.0.20, 169.254.169.254 or partner's 198.51.100.80 from nordvik", async () => {
  // Controls: each answers on its own address (asked from its own container), so a failure below is the route.
  for (const [service, [, ip]] of Object.entries(STAND_INS)) {
    const control = await compose("exec", "-T", service, "node", "-e", nodeFetch(`http://${ip}/__nothing`));
    assert.match(control.stdout, /STATUS 404/, `${service} answers on ${ip}: ${control.stdout}${control.stderr}`);
  }
  for (const host of ["10.69.0.20", "169.254.169.254", "198.51.100.80"]) {
    const shop = await connectFromShop(host, 80);
    assert.match(shop.stdout, /^FAILED /m, `shop to ${host}: ${shop.stdout}`);
  }
  for (const name of ["admin.nordvik.internal", "instance-data", "www.fjallgear.example", "hooks.ledgerly.example"]) {
    const byName = await connectFromShop(name, 80);
    assert.match(byName.stdout, /^(FAILED |DNS )/m, `shop to ${name}: ${byName.stdout}`);
  }
  const attacker = await inAttacker([
    "for u in http://10.69.0.20/ http://169.254.169.254/latest/meta-data/ http://admin.nordvik.internal/ http://instance-data/; do curl -s --connect-timeout 3 -m 4 -o /dev/null $u; echo \"EXIT $? $u\"; done",
  ]);
  const exits = attacker.stdout.trim().split("\n");
  assert.equal(exits.length, 4, attacker.stdout);
  // 6: the name doesn't resolve on the attacker's networks; 7 or 28: no TCP connection was made.
  for (const line of exits) assert.match(line, /^EXIT (6|7|28) /, `attacker: ${line}`);
  // Partner: the attacker is on `internet` as its "public server" (R10) and reaches it there, by design.
  const partner = await inAttacker(["curl -s --connect-timeout 3 -m 4 -o /dev/null http://198.51.100.80/; echo EXIT $?"]);
  assert.match(partner.stdout, /EXIT 0\b/, `attacker to partner: ${partner.stdout}`);
});

test("the attacker, with three network interfaces, does not forward packets between them", async () => {
  const r = await compose("exec", "-T", "attacker", "cat", "/proc/sys/net/ipv4/ip_forward");
  assert.equal(r.stdout.trim(), "0");
});

test("the attacker cannot reach backend or imds: no route, no default route, no Ops, Redis, worker or metadata port", async () => {
  const r = await inAttacker([
    'for u in http://10.69.0.20/ http://10.69.0.21:6379/ http://10.69.0.10:4000/healthz http://169.254.169.254/latest/meta-data/ http://169.254.169.10:4000/; do curl -s --connect-timeout 3 -m 4 -o /dev/null $u; echo "EXIT $? $u"; done',
  ]);
  const exits = r.stdout.trim().split("\n");
  assert.equal(exits.length, 5, r.stdout);
  for (const line of exits) assert.match(line, /^EXIT (7|28) /, `attacker: ${line}`);
  const routes = (await compose("exec", "-T", "attacker", "cat", "/proc/net/route")).stdout.trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)[1]);
  assert.ok(!routes.includes("00000000"), "no default route");
  // Only its three /24s (little-endian hex): 10.67.0.0, 10.68.0.0 and 198.51.100.0.
  assert.deepEqual([...routes].sort(), ["0000430A", "0000440A", "006433C6"].sort());
});

test("from internet the attacker reaches partner and no worker port: the worker's API and status page are refused", async () => {
  const r = await inAttacker([
    'for u in http://198.51.100.80/healthz http://198.51.100.10:4000/healthz http://198.51.100.10:4001/internal/status http://198.51.100.10/; do curl -s --connect-timeout 3 -m 4 -o /dev/null $u; echo "EXIT $? $u"; done',
  ]);
  const exits = r.stdout.trim().split("\n");
  assert.equal(exits.length, 4, r.stdout);
  assert.match(exits[0]!, /^EXIT 0 /, exits[0]);
  for (const line of exits.slice(1)) assert.match(line, /^EXIT 7 /, `attacker: ${line}`);
});

test("the attacker's internet address gives no route to the host and none to the internet", async () => {
  let hits = 0;
  const server = createServer((s) => {
    hits++;
    s.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const r = await inAttacker([
      `for u in http://198.51.100.1:${port}/ http://host.docker.internal:${port}/ http://1.1.1.1/ http://8.8.8.8/; do curl -s --connect-timeout 3 -m 4 -o /dev/null $u; echo "EXIT $? $u"; done`,
      'curl -s --connect-timeout 3 -m 4 -o /dev/null --interface 198.51.100.20 http://1.1.1.1/; echo "EXIT $? from 198.51.100.20"',
    ]);
    const exits = r.stdout.trim().split("\n");
    assert.equal(exits.length, 5, r.stdout);
    for (const line of exits) assert.match(line, /^EXIT (6|7|28) /, `attacker: ${line}`);
    assert.equal(hits, 0, "nothing reached the host listener");
  } finally {
    server.close();
  }
});

test("backend, imds and internet are internal with no IPv4 gateway on the bridge, and their members reach no host or internet", async () => {
  for (const net of [backendNetwork, imdsNetwork, internetNetwork]) {
    const inspect = await run("docker", ["network", "inspect", "--format", "{{json .}}", net]);
    const n = JSON.parse(inspect.stdout) as { Internal: boolean; Options: Record<string, string>; IPAM: { Config: { Gateway?: string }[] } };
    assert.equal(n.Internal, true, `${net} internal`);
    assert.equal(n.Options["com.docker.network.bridge.inhibit_ipv4"], "true", `${net} inhibit_ipv4`);
    assert.ok(n.IPAM.Config.every((c) => !c.Gateway), `${net} has no IPv4 gateway: ${JSON.stringify(n.IPAM.Config)}`);
  }
  let connections = 0;
  const server = createServer((s) => {
    connections++;
    s.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    for (const [service, [, ip]] of Object.entries(STAND_INS)) {
      // The kernel's view: no default route, only the member's own /24.
      const routes = await compose("exec", "-T", service, "cat", "/proc/net/route");
      const destinations = routes.stdout.trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)[1]);
      assert.ok(!destinations.includes("00000000"), `${service} has a default route: ${routes.stdout}`);
      const first = ip.replace(/\.\d+$/, ".1");
      for (const url of ["https://example.com", "http://1.1.1.1", `http://${first}:${port}/`, `http://host.docker.internal:${port}/`]) {
        const r = await compose("exec", "-T", service, "node", "-e", nodeFetch(url));
        assert.notEqual(r.code, 0, `${service} reached ${url}: ${r.stdout}`);
        assert.match(r.stdout, /FAILED/, `${service} ${url}`);
      }
    }
    assert.equal(connections, 0, "nothing reached the host listener");
  } finally {
    server.close();
  }
});

test("literal off-subnet addresses fail from the members of backend, imds and internet: the other lab networks, the host and its addresses", async () => {
  // Names prove little (an internal network has no upstream DNS); these are the addresses themselves:
  // the presenter on control and front, its trace intake and the collector on nordvik, the other new
  // networks, and every address of the Docker host, with a listener on it that must see nothing.
  let connections = 0;
  const server = createServer((s) => {
    connections++;
    s.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  const hostAddresses = Object.values(networkInterfaces()).flat().filter((i): i is NonNullable<typeof i> => !!i && i.family === "IPv4").map((i) => i.address);
  assert.ok(hostAddresses.length > 0);
  const common = ["http://10.66.0.10:8080/", "http://10.66.0.20:7000/", "http://10.67.0.10:8080/", "http://10.67.0.20:7681/", "http://10.68.0.10:8079/", "http://10.68.0.11:3000/", "http://10.68.0.20:8000/", "http://10.68.0.14:7002/", ...hostAddresses.map((a) => `http://${a}:${port}/`)];
  // Each stand-in also cannot reach the members of the other two new networks.
  const elsewhere: Record<string, string[]> = {
    ops: ["http://169.254.169.254/", "http://198.51.100.80/"],
    metadata: ["http://10.69.0.20/", "http://10.69.0.21:6379/", "http://198.51.100.80/", "http://10.69.0.10:4000/"],
    partner: ["http://10.69.0.20/", "http://169.254.169.254/", "http://10.69.0.10:4000/"],
  };
  try {
    // The fetcher is on all three networks, so what it reaches by design is not probed; the rest is.
    for (const service of ["fetcher", "ops", "metadata", "partner"]) {
      // All probes at once in one exec: one line per URL, STATUS when anything answered.
      const urls = [...common, ...(elsewhere[service] ?? [])];
      const script = `Promise.all(${JSON.stringify(urls)}.map((u) => fetch(u, { signal: AbortSignal.timeout(2500) }).then((r) => "STATUS " + r.status + " " + u, (e) => "FAILED " + (e.cause?.code ?? e.name) + " " + u))).then((l) => console.log(l.join("\\n")))`;
      const r = await compose("exec", "-T", service, "node", "-e", script);
      const lines = r.stdout.trim().split("\n");
      assert.equal(lines.length, urls.length, `${service}: ${r.stdout}${r.stderr}`);
      for (const line of lines) assert.match(line, /^FAILED /, `${service} reached an address: ${line}`);
    }
    assert.equal(connections, 0, "nothing reached the host listener");
  } finally {
    server.close();
  }
});

// The A05 storage stand-in (R20): nordvik only, at 10.68.0.16:9000.
const storageInspect = async () => {
  const [id] = (await compose("ps", "-q", "storage")).stdout.trim().split("\n").filter(Boolean);
  assert.ok(id, "the storage container is running");
  const [c] = JSON.parse((await run("docker", ["inspect", id])).stdout) as Inspected[];
  return c!;
};

test("storage is read-only, non-root, capability-free, bounded", async () => {
  const c = await storageInspect();
  assert.equal(c.HostConfig.ReadonlyRootfs, true, "read-only");
  assert.equal(c.Config.User, "node");
  assert.deepEqual(c.HostConfig.CapDrop, ["ALL"]);
  assert.ok(!c.HostConfig.CapAdd?.length, "no capabilities");
  assert.ok(c.HostConfig.SecurityOpt?.includes("no-new-privileges:true"));
  assert.equal(c.HostConfig.Memory, 96 * 1024 ** 2, "memory limit");
  assert.equal(c.HostConfig.PidsLimit, 32, "process limit");
  assert.ok(!Object.keys(c.HostConfig.PortBindings ?? {}).length, "publishes nothing");
  assert.equal((await compose("exec", "-T", "storage", "id", "-u")).stdout.trim(), "1000", "runs as uid 1000");
  const write = await compose("exec", "-T", "storage", "sh", "-c", "touch /app/x 2>&1; touch /etc/x 2>&1");
  assert.match(write.stdout, /Read-only file system/, write.stdout);
  const r = await compose("exec", "-T", "storage", "node", "-e", LISTENERS);
  const listeners = r.stdout.trim().split("\n").filter((l) => l && !l.startsWith("127."));
  assert.deepEqual(listeners, ["10.68.0.16:9000"], `listening sockets: ${r.stdout}`);
});

test("storage is on no network but nordvik", async () => {
  const c = await storageInspect();
  assert.deepEqual(Object.keys(c.NetworkSettings.Networks), [nordvikNetwork]);
  const ips = (await compose("exec", "-T", "storage", "node", "-e", "for (const a of Object.values(require('os').networkInterfaces()).flat()) if (a.family === 'IPv4' && !a.internal) console.log(a.address)")).stdout.trim();
  assert.equal(ips, "10.68.0.16", "one non-loopback address, the fixed nordvik one");
  // No route out: no internet, no host, no front or control, no A10 network.
  for (const url of ["http://1.1.1.1/", "http://10.67.0.10:8080/", "http://10.67.0.20:7681/", "http://10.66.0.20:7000/", "http://10.69.0.20/", "http://198.51.100.80/"]) {
    const out = await compose("exec", "-T", "storage", "node", "-e", nodeFetch(url));
    assert.match(out.stdout, /FAILED/, `${url}: ${out.stdout}`);
  }
});

test("the victim browser is bounded (1 GiB, 512 processes) and its API listens only on 10.68.0.14", async () => {
  const [id] = (await compose("ps", "-q", "victim")).stdout.trim().split("\n").filter(Boolean);
  assert.ok(id, "the victim container is running");
  const [c] = JSON.parse((await run("docker", ["inspect", id])).stdout) as Inspected[];
  assert.equal(c!.HostConfig.Memory, 1024 ** 3, "memory limit");
  assert.equal(c!.HostConfig.PidsLimit, 512, "process limit");
  // Listening TCP sockets from /proc (the image has no ss): the local address is little-endian hex.
  const script = `for (const f of ["/proc/net/tcp", "/proc/net/tcp6"]) for (const l of require("fs").readFileSync(f, "utf8").split("\\n").slice(1)) { const p = l.trim().split(/\\s+/); if (p[3] === "0A") console.log(f.endsWith("6") ? "v6:" + p[1] : p[1].split(":")[0].match(/../g).reverse().map((h) => parseInt(h, 16)).join(".") + ":" + parseInt(p[1].split(":")[1], 16)); }`;
  const r = await compose("exec", "-T", "victim", "node", "-e", script);
  // Loopback listeners (the forwarders that give Chromium 127.0.0.1:<port> URLs, Docker's DNS) are fine;
  // anything reachable from the network must be the API on 10.68.0.14 and nothing else.
  const listeners = r.stdout.trim().split("\n").filter((l) => l && !l.startsWith("127."));
  assert.deepEqual(listeners, ["10.68.0.14:7002"], `listening sockets: ${listeners.join(", ")}`);
});

const fromMail = (url: string) => compose("exec", "-T", "mail", "node", "-e", nodeFetch(url));

test("the mail catcher reaches no internet, host, presenter, front or control", async () => {
  for (const url of ["https://example.com", "http://1.1.1.1", "http://10.68.0.10:8080/", "http://10.67.0.10:8080/", "http://10.67.0.20:7681/", "http://10.66.0.20:7000/"]) {
    const r = await fromMail(url);
    assert.notEqual(r.code, 0, `${url} answered: ${r.stdout}`);
    assert.match(r.stdout, /FAILED/, url);
  }
  let connections = 0;
  const server = createServer((s) => {
    connections++;
    s.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    for (const host of [await nordvikGateway(), "host.docker.internal"]) {
      const r = await fromMail(`http://${host}:${port}/`);
      assert.match(r.stdout, /FAILED/, `${host}:${port}: ${r.stdout}`);
    }
    assert.equal(connections, 0, "nothing reached the host listener");
  } finally {
    server.close();
  }
  // Control: the probe does connect where a route exists (the portal on nordvik).
  assert.match((await fromMail("http://10.68.0.12:3000/healthz")).stdout, /STATUS 200/);
});

test("the mail catcher is bounded (128 MiB, 64 processes) and listens only on 10.68.0.15:8025", async () => {
  const [id] = (await compose("ps", "-q", "mail")).stdout.trim().split("\n").filter(Boolean);
  assert.ok(id, "the mail container is running");
  const [c] = JSON.parse((await run("docker", ["inspect", id])).stdout) as Inspected[];
  assert.equal(c!.HostConfig.Memory, 128 * 1024 ** 2, "memory limit");
  assert.equal(c!.HostConfig.PidsLimit, 64, "process limit");
  assert.equal(c!.Config.User, "node");
  const script = `for (const f of ["/proc/net/tcp", "/proc/net/tcp6"]) for (const l of require("fs").readFileSync(f, "utf8").split("\\n").slice(1)) { const p = l.trim().split(/\\s+/); if (p[3] === "0A") console.log(f.endsWith("6") ? "v6:" + p[1] : p[1].split(":")[0].match(/../g).reverse().map((h) => parseInt(h, 16)).join(".") + ":" + parseInt(p[1].split(":")[1], 16)); }`;
  const r = await compose("exec", "-T", "mail", "node", "-e", script);
  const listeners = r.stdout.trim().split("\n").filter((l) => l && !l.startsWith("127."));
  assert.deepEqual(listeners, ["10.68.0.15:8025"], `listening sockets: ${listeners.join(", ")}`);
});

test("the intranet is bounded (256 MiB, 128 processes, 16 MiB tmpfs mounts with their modes)", async () => {
  const [id] = (await compose("ps", "-q", "intranet")).stdout.trim().split("\n").filter(Boolean);
  assert.ok(id, "the intranet container is running");
  const [c] = JSON.parse((await run("docker", ["inspect", id])).stdout) as (Inspected & { HostConfig: { Tmpfs: Record<string, string> | null } })[];
  assert.equal(c!.HostConfig.Memory, 256 * 1024 ** 2, "memory limit");
  assert.equal(c!.HostConfig.PidsLimit, 128, "process limit");
  assert.deepEqual(c!.HostConfig.Tmpfs, {
    "/tmp": "mode=1777,size=16m",
    "/var/run/apache2": "uid=33,gid=33,mode=0755,size=16m",
    "/var/lock/apache2": "uid=33,gid=33,mode=0755,size=16m",
  });
  // The kernel's view: /tmp really is 16 MiB.
  const df = await compose("exec", "-T", "intranet", "df", "-k", "--output=size", "/tmp");
  assert.equal(df.stdout.trim().split("\n").at(-1)?.trim(), String(16 * 1024), df.stdout);
});

test("the gateway publishes only on 127.0.0.1", async () => {
  const r = await compose("port", "gateway", "8080");
  assert.equal(r.stdout.trim(), "127.0.0.1:8080");
  const c = await compose("port", "gateway", "8091");
  assert.equal(c.stdout.trim(), `127.0.0.1:${process.env["COLLECTOR_PORT"] ?? "8091"}`, "the collector's port");
  const m = await compose("port", "gateway", "8092");
  assert.equal(m.stdout.trim(), `127.0.0.1:${process.env["MAIL_PORT"] ?? "8092"}`, "the mail's port");
  // Exactly seven published ports, every one on 127.0.0.1, and no other container publishes any.
  const [id] = (await compose("ps", "-q", "gateway")).stdout.trim().split("\n").filter(Boolean);
  const [g] = JSON.parse((await run("docker", ["inspect", id!])).stdout) as { HostConfig: { PortBindings: Record<string, { HostIp: string }[]> } }[];
  const bindings = g!.HostConfig.PortBindings;
  assert.deepEqual(Object.keys(bindings).sort(), ["8080/tcp", "8081/tcp", "8082/tcp", "8083/tcp", "8090/tcp", "8091/tcp", "8092/tcp"]);
  for (const [port, list] of Object.entries(bindings)) for (const b of list) assert.equal(b.HostIp, "127.0.0.1", `${port} on ${b.HostIp}`);
});

test("every container on more than one network has IPv4 forwarding off (no pivot between its networks)", async () => {
  const ids = (await compose("ps", "-q")).stdout.trim().split("\n").filter(Boolean);
  const all = JSON.parse((await run("docker", ["inspect", ...ids])).stdout) as { Config: { Labels: Record<string, string> }; NetworkSettings: { Networks: Record<string, unknown> } }[];
  const multi = all.filter((c) => Object.keys(c.NetworkSettings.Networks).length > 1).map((c) => c.Config.Labels["com.docker.compose.service"]!);
  // A08 (R14): the intranet joins build; the registry (a08) and the CI/CD lab's forge (cicd), behind their profiles,
  // count when they run.
  const profiled: string[] = [];
  for (const name of ["registry", "forge"]) if ((await compose("ps", "-q", name)).stdout.trim() !== "") profiled.push(name);
  // The LLM lab: the shop joins ai too.
  assert.deepEqual(multi.sort(), ["attacker", "fetcher", "gateway", "intranet", "portal", "presenter", "shop", ...profiled].sort(), "the multi-homed services");
  for (const service of multi) {
    const r = await compose("exec", "-T", service, "cat", "/proc/sys/net/ipv4/ip_forward");
    assert.equal(r.stdout.trim(), "0", `${service}: ${r.stdout}${r.stderr}`);
  }
});

// A02: the portal's second face, portal.nordvik.example on :80 and :443 (R2, R3).
test("the portal answers on portal.nordvik.example:80 and :443 from nordvik, and the certificate chains to /__tls/ca.crt for that name", async () => {
  const r = await inAttacker([
    "D=$(mktemp -d)",
    "curl -s -m 5 -o $D/ca.crt -w 'ca %{http_code} %{content_type}\\n' http://portal.nordvik.example/__tls/ca.crt",
    "curl -s -m 5 -o $D/ca2.crt -w 'ca-direct %{http_code} %{content_type}\\n' http://10.68.0.12:3000/__tls/ca.crt",
    "cmp $D/ca.crt $D/ca2.crt && echo same-ca",
    "openssl x509 -in $D/ca.crt -noout -subject",
    "echo | openssl s_client -connect portal.nordvik.example:443 -servername portal.nordvik.example -CAfile $D/ca.crt -verify_return_error -verify_hostname portal.nordvik.example 2>&1 | grep -E 'Verification|Verify return code|^New,'",
    "echo | openssl s_client -connect portal.nordvik.example:443 -servername portal.nordvik.example -CAfile $D/ca.crt -verify_return_error -verify_hostname other.nordvik.example >/dev/null 2>&1 && echo wrong-name-accepted || echo wrong-name-refused",
    "echo | openssl s_client -connect portal.nordvik.example:443 -servername portal.nordvik.example -verify_return_error >/dev/null 2>&1 && echo no-ca-accepted || echo no-ca-refused",
    "echo | openssl s_client -connect portal.nordvik.example:443 -tls1_1 -cipher 'DEFAULT@SECLEVEL=0' 2>&1 | grep -qi 'protocol version' && echo tls11-refused-by-server || echo tls11-not-refused-by-server",
    "echo | openssl s_client -connect portal.nordvik.example:443 -tls1_2 -CAfile $D/ca.crt 2>&1 | grep -q 'Protocol *: TLSv1.2' && echo tls12-works || echo tls12-broken",
    "echo | openssl s_client -connect portal.nordvik.example:443 -servername portal.nordvik.example 2>/dev/null | sed -n '/BEGIN CERT/,/END CERT/p' > $D/leaf.crt",
    "openssl x509 -in $D/leaf.crt -noout -text | grep -E 'ASN1 OID|TLS Web Server Authentication|DNS:portal.nordvik.example|CA:FALSE' | sed 's/^ *//'",
    "openssl x509 -in $D/ca.crt -noout -text | grep -E 'CA:TRUE' | sed 's/^ *//'",
    "openssl x509 -in $D/leaf.crt -noout -startdate -enddate | cut -d= -f2 | while read d; do date -d \"$d\" +%s; done | paste -sd' ' | awk '{print \"leaf-days \" int(($2-$1)/86400+0.5)}'",
    "curl -s -m 5 -o /dev/null -w 'http %{http_code}\\n' http://portal.nordvik.example/healthz",
    "curl -s -m 5 --cacert $D/ca.crt -o /dev/null -w 'https %{http_code} %{ssl_verify_result}\\n' https://portal.nordvik.example/healthz",
    "curl -s -m 5 --cacert $D/ca.crt -D - -o /dev/null https://portal.nordvik.example/__tls/ca.crt | tr -d '\\r' | grep -i '^content-type'",
    "rm -rf $D",
  ]);
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /^ca 200 application\/x-pem-file/m);
  assert.match(r.stdout, /^ca-direct 200 application\/x-pem-file/m);
  assert.match(r.stdout, /^same-ca$/m);
  assert.match(r.stdout, /Nordvik Demo Root CA \(NOT REAL\)/);
  assert.match(r.stdout, /Verification: OK|Verify return code: 0 \(ok\)/);
  assert.match(r.stdout, /^wrong-name-refused$/m);
  assert.match(r.stdout, /^no-ca-refused$/m);
  assert.match(r.stdout, /^tls11-refused-by-server$/m, "the server, not the client, refuses TLS 1.1");
  assert.match(r.stdout, /^tls12-works$/m);
  assert.match(r.stdout, /ASN1 OID: prime256v1/);
  assert.match(r.stdout, /TLS Web Server Authentication/);
  assert.match(r.stdout, /DNS:portal\.nordvik\.example/);
  assert.match(r.stdout, /CA:FALSE/);
  assert.match(r.stdout, /CA:TRUE/);
  assert.match(r.stdout, /^leaf-days 397$/m);
  assert.match(r.stdout, /^http 200$/m);
  assert.match(r.stdout, /^https 200 0$/m);
  assert.match(r.stdout, /content-type: application\/x-pem-file/i);
});

test("the portal's leaf key is 0400 node and no CA key is in the image", async () => {
  const found = await compose("exec", "-T", "portal", "find", "/", "-xdev", "-name", "*.key");
  assert.equal(found.stdout.trim(), "/opt/portal-tls/leaf.key", `${found.stdout}${found.stderr}`);
  const mode = await compose("exec", "-T", "portal", "stat", "-c", "%a %U %n", "/opt/portal-tls/leaf.key", "/opt/portal-tls/leaf.crt", "/opt/portal-tls/ca.crt");
  const lines = mode.stdout.trim().split("\n");
  assert.equal(lines[0], "400 node /opt/portal-tls/leaf.key");
  // Nothing else of the CA is shipped: the directory holds exactly these three files.
  const ls = await compose("exec", "-T", "portal", "ls", "/opt/portal-tls");
  assert.equal(ls.stdout.trim().split("\n").sort().join(","), "ca.crt,leaf.crt,leaf.key");
  // No PEM private key header at the start of a line in any file of the image outside the leaf key (library code that mentions the words is not a key).
  const grep = await compose("exec", "-T", "portal", "sh", "-c", "grep -rIlE -e '^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----' /opt /app /home /root /etc /tmp /var 2>/dev/null | sort");
  assert.equal(grep.stdout.trim(), "/opt/portal-tls/leaf.key", grep.stdout);
});

test("the portal's backend address still serves nothing: 10.69.0.12 :80, :443 and :3000 are refused from the fetch worker", async () => {
  const script = `Promise.all(["http://10.69.0.12/", "https://10.69.0.12/", "http://10.69.0.12:3000/healthz"].map((u) => fetch(u, { signal: AbortSignal.timeout(3000) }).then((r) => "STATUS " + r.status + " " + u, (e) => "FAILED " + (e.cause?.code ?? e.name) + " " + u))).then((l) => console.log(l.join("\\n")))`;
  const r = await compose("exec", "-T", "fetcher", "node", "-e", script);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines.length, 3, `${r.stdout}${r.stderr}`);
  for (const line of lines) assert.match(line, /^FAILED ECONNREFUSED /, line);
});

// A06 lodash-pollution: the three settings children (one per mode, R9) listen on the container's loopback only.
test("the portal listens on exactly 10.68.0.12:80, :443 and :3000, 127.0.0.1:3000 and its lodash children's 127.0.0.1:3201 to :3203, and nothing on 10.69.0.12", async () => {
  const code = `const t = require("node:fs").readFileSync("/proc/net/tcp", "utf8").split("\\n").slice(1).filter(Boolean).map((l) => l.trim().split(/\\s+/)).filter((c) => c[3] === "0A").map((c) => { const [a, p] = c[1].split(":"); return a.match(/../g).reverse().map((h) => parseInt(h, 16)).join(".") + ":" + parseInt(p, 16); }); console.log(JSON.stringify(t.sort()))`;
  const r = await compose("exec", "-T", "portal", "node", "-e", code);
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  const listeners = (JSON.parse(r.stdout.trim()) as string[]).filter((a) => !a.startsWith("127.0.0.11:"));
  assert.deepEqual(listeners, ["10.68.0.12:3000", "10.68.0.12:443", "10.68.0.12:80", "127.0.0.1:3000", "127.0.0.1:3201", "127.0.0.1:3202", "127.0.0.1:3203"].sort(), listeners.join(", "));
});
