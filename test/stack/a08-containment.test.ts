// A08's containment at runtime (Review Focus 1 and 2). The build network and the intranet's join are checked from
// Task 2 on; each A08 service's own checks skip while its container doesn't run, and the task that adds the service
// (Tasks 6–9) fills in its test-hook checks below, which are todos until then. Run with the a08 profile up for the
// whole file: `docker compose --profile a06 --profile a08 up -d --build --wait`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { OPTIONAL_SERVICES } from "../../presenter/src/config.ts";
import { ORIGINS, buildFrom, compose, serviceRunning, waitHealthy } from "./helpers.ts";

const run = promisify(execFile);
const project = process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10";
const nordvik = `${project}_nordvik`;
const build = `${project}_build`;
const oplog = `${project}_oplog`;
const ai = `${project}_ai`;

/** A08's five services, each with what it must be at runtime: [networks, address(es), mem MiB, pids]. */
const A08: Record<string, { networks: string[]; ips: Record<string, string>; mib: number; pids: number }> = {
  vendors: { networks: [nordvik], ips: { [nordvik]: "10.68.0.18" }, mib: 96, pids: 32 },
  registry: { networks: [build, nordvik].sort(), ips: { [nordvik]: "10.68.0.19", [build]: "10.70.0.20" }, mib: 256, pids: 64 },
  builder: { networks: [build], ips: { [build]: "10.70.0.10" }, mib: 384, pids: 128 },
  prefs: { networks: [nordvik], ips: { [nordvik]: "10.68.0.21" }, mib: 128, pids: 32 },
  agent: { networks: [nordvik], ips: { [nordvik]: "10.68.0.22" }, mib: 128, pids: 32 },
};
const running: Record<string, boolean> = Object.fromEntries(await Promise.all(Object.keys(A08).map(async (n) => [n, await serviceRunning(n)] as const)));
const skipUnless = (name: string) => (running[name] ? false : `${name} isn't running (docker compose --profile a08 up -d ${name})`);

interface Inspected {
  Config: { User: string; Labels: Record<string, string> };
  HostConfig: { Memory: number; PidsLimit: number | null; ReadonlyRootfs: boolean; CapAdd: string[] | null; CapDrop: string[] | null; SecurityOpt: string[] | null; PortBindings: Record<string, unknown> | null };
  NetworkSettings: { Networks: Record<string, { IPAddress?: string }> };
}
async function inspect(service: string): Promise<Inspected> {
  const [id] = (await compose("ps", "-q", service)).stdout.trim().split("\n").filter(Boolean);
  assert.ok(id, `the ${service} container is running`);
  return (JSON.parse((await run("docker", ["inspect", id])).stdout) as Inspected[])[0]!;
}

/** A connect attempt from a Node container: prints OPEN or FAILED <code>. */
const connectFrom = (service: string, host: string, port: number) =>
  compose("exec", "-T", service, "node", "-e", `const s=require("node:net").connect({host:${JSON.stringify(host)},port:${port},timeout:3000});s.on("connect",()=>{console.log("OPEN");s.destroy()});s.on("timeout",()=>{console.log("FAILED timeout");s.destroy()});s.on("error",e=>console.log("FAILED "+e.code))`);

/** Listening TCP sockets in a Node container, from /proc: "a.b.c.d:port" or "v6:…". */
const LISTENERS = `for (const f of ["/proc/net/tcp", "/proc/net/tcp6"]) for (const l of require("fs").readFileSync(f, "utf8").split("\\n").slice(1)) { const p = l.trim().split(/\\s+/); if (p[3] === "0A") console.log(f.endsWith("6") ? "v6:" + p[1] : p[1].split(":")[0].match(/../g).reverse().map((h) => parseInt(h, 16)).join(".") + ":" + parseInt(p[1].split(":")[1], 16)); }`;

// --- From Task 2: the build network and the intranet ---

test("build is internal, with no IPv4 gateway on its bridge and the host given no address", async () => {
  const n = JSON.parse((await run("docker", ["network", "inspect", "--format", "{{json .}}", build])).stdout) as { Internal: boolean; Options: Record<string, string>; IPAM: { Config: { Subnet?: string; Gateway?: string; IPRange?: string }[] } };
  assert.equal(n.Internal, true);
  assert.equal(n.Options["com.docker.network.bridge.inhibit_ipv4"], "true");
  assert.deepEqual(n.IPAM.Config.map((c) => c.Subnet), ["10.70.0.0/24"]);
  assert.ok(n.IPAM.Config.every((c) => !c.Gateway && !c.IPRange), JSON.stringify(n.IPAM.Config));
});

test("the intranet is on nordvik at 10.68.0.13, build at 10.70.0.13, oplog at 10.72.0.13 and ai at 10.73.0.13, has no default route and forwards nothing", async () => {
  const c = await inspect("intranet");
  assert.deepEqual(Object.keys(c.NetworkSettings.Networks).sort(), [ai, build, nordvik, oplog].sort());
  assert.equal(c.NetworkSettings.Networks[nordvik]?.IPAddress, "10.68.0.13");
  assert.equal(c.NetworkSettings.Networks[build]?.IPAddress, "10.70.0.13");
  assert.equal(c.NetworkSettings.Networks[oplog]?.IPAddress, "10.72.0.13");
  assert.equal(c.NetworkSettings.Networks[ai]?.IPAddress, "10.73.0.13");
  const routes = (await compose("exec", "-T", "intranet", "cat", "/proc/net/route")).stdout.trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)[1]);
  // Only its four /24s (little-endian hex): 10.68.0.0, 10.70.0.0, A09's oplog 10.72.0.0 and the LLM lab's ai 10.73.0.0.
  assert.deepEqual([...routes].sort(), ["0000440A", "0000460A", "0000480A", "0000490A"].sort());
  assert.equal((await compose("exec", "-T", "intranet", "cat", "/proc/sys/net/ipv4/ip_forward")).stdout.trim(), "0");
});

test("the intranet reaches nothing on build's or oplog's bridge address, and no lab network beyond its own three", async () => {
  // php's own HTTP client, as www-data: 10.70.0.1 would be the host's address on build (inhibit_ipv4 gives it none).
  const probe = (url: string) =>
    compose("exec", "-T", "intranet", "php", "-r", `$c=stream_context_create(["http"=>["timeout"=>3,"ignore_errors"=>true]]); $r=@file_get_contents(${JSON.stringify(url)},false,$c); echo $r===false?"FAILED":"OPEN";`);
  for (const url of ["http://10.70.0.1/", "http://10.72.0.1/", "http://10.69.0.10:4000/healthz", "http://10.67.0.10:8080/", "http://10.66.0.20:7000/"]) {
    assert.equal((await probe(url)).stdout.trim(), "FAILED", url);
  }
});

test("build-health.php answers 404 for any other name, and for the registry and the builder exactly whether they run (F3)", async () => {
  const get = (q: string) => fetch(`${ORIGINS.intranet}/build-health.php?${q}`, { signal: AbortSignal.timeout(5000) });
  for (const q of ["service=vendors", "service=", "service=http://10.70.0.20:4873/", "other=1"]) assert.equal((await get(q)).status, 404, q);
  for (const name of ["registry", "builder"]) {
    const res = await get(`service=${name}`);
    assert.equal(res.status, running[name] ? 200 : 503, `${name}: ${await res.text()}`);
  }
  // The presenter probes the same URLs (config.ts).
  for (const name of ["registry", "builder"]) assert.equal(OPTIONAL_SERVICES.find((o) => o.name === name)?.healthUrl, `http://intranet:8080/build-health.php?service=${name}`);
});

test("the intranet's Reset succeeds whatever runs: each running A08 service of the intranet's is restarted, each stopped one noted (F2)", { timeout: 600_000 }, async () => {
  // Every optional service the intranet's Reset takes along (A09's log store too), running or not before the Reset.
  const along = OPTIONAL_SERVICES.filter((s) => s.resetsWith?.includes("intranet"));
  const wasRunning = Object.fromEntries(await Promise.all(along.map(async (o) => [o.name, running[o.name] ?? (await serviceRunning(o.name))] as const)));
  // presenterApi's 30 s bound is too short for a Reset that restarts the registry too: the presenter's own budget here.
  const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGINS.presenter },
    body: JSON.stringify({ scope: { kind: "service", name: "intranet" } }),
    signal: AbortSignal.timeout(300_000),
  });
  const r = { status: res.status, text: await res.text() };
  assert.equal(r.status, 200, r.text);
  const result = JSON.parse(r.text) as { restarted: string[]; note?: string };
  assert.ok(result.restarted.includes("intranet"), r.text);
  for (const o of along) {
    if (wasRunning[o.name]) assert.ok(result.restarted.includes(o.name), `${o.name} runs, so it is restarted: ${r.text}`);
    else assert.match(result.note ?? "", new RegExp(`the ${o.label} wasn't running`), r.text);
  }
  await waitHealthy("intranet", 90_000);
});

// --- Per service (Tasks 6–9 make these run) ---

for (const [name, want] of Object.entries(A08)) {
  test(`${name} is read-only, node, capability-free, resettable, bounded (${want.mib} MiB, ${want.pids} processes) and on its planned networks`, { skip: skipUnless(name) }, async () => {
    const c = await inspect(name);
    assert.equal(c.HostConfig.ReadonlyRootfs, true, "read-only");
    assert.equal(c.Config.User, "node", "user");
    assert.deepEqual(c.HostConfig.CapDrop, ["ALL"]);
    assert.ok(!c.HostConfig.CapAdd?.length, `adds ${c.HostConfig.CapAdd}`);
    assert.ok(c.HostConfig.SecurityOpt?.includes("no-new-privileges:true"), "no-new-privileges");
    assert.ok(!Object.keys(c.HostConfig.PortBindings ?? {}).length, "publishes nothing");
    assert.equal(c.Config.Labels["nordvik.resettable"], "true");
    assert.equal(c.HostConfig.Memory, want.mib * 1024 ** 2, "memory limit");
    assert.equal(c.HostConfig.PidsLimit, want.pids, "process limit");
    assert.deepEqual(Object.keys(c.NetworkSettings.Networks).sort(), want.networks);
    for (const [net, ip] of Object.entries(want.ips)) assert.equal(c.NetworkSettings.Networks[net]?.IPAddress, ip, `${name} on ${net}`);
  });
}

test("from the builder only the registry (10.70.0.20:4873), the intranet (10.70.0.13:8080) and the forge's build face (10.70.0.23:3000) connect; the collector, the portal, the fetch worker and the forge's nordvik face fail", { skip: skipUnless("builder") }, async () => {
  // P-F10: the CI/CD lab's forge serves the builder its archives on build (it runs behind the cicd profile).
  const forgeRuns = await serviceRunning("forge");
  for (const [host, port] of [["10.70.0.20", 4873], ["10.70.0.13", 8080], ["10.70.0.23", 3000]] as const) {
    if (host === "10.70.0.20" && !running["registry"]) continue;
    if (host === "10.70.0.23" && !forgeRuns) continue;
    assert.equal((await connectFrom("builder", host, port)).stdout.trim(), "OPEN", `${host}:${port}`);
  }
  for (const [host, port] of [["10.68.0.20", 8000], ["10.68.0.12", 3000], ["10.69.0.10", 4000], ["10.68.0.13", 8080], ["10.70.0.1", 80], ["10.68.0.23", 3000]] as const) {
    assert.match((await connectFrom("builder", host, port)).stdout.trim(), /^FAILED /, `${host}:${port}`);
  }
});

test("prefs and the agent reach nordvik only: neither build, backend nor the host's bridge address", { skip: !running["prefs"] && !running["agent"] ? "neither prefs nor the agent runs" : false }, async () => {
  for (const name of ["prefs", "agent"].filter((n) => running[n])) {
    for (const [host, port] of [["10.70.0.20", 4873], ["10.70.0.10", 4200], ["10.69.0.10", 4000], ["10.68.0.1", 80]] as const) {
      assert.match((await connectFrom(name, host, port)).stdout.trim(), /^FAILED /, `${name} to ${host}:${port}`);
    }
  }
});

test("the registry listens on 10.70.0.20:4873 only, nothing on its nordvik address 10.68.0.19", { skip: skipUnless("registry") }, async () => {
  const r = await compose("exec", "-T", "registry", "node", "-e", LISTENERS);
  const listeners = r.stdout.trim().split("\n").filter((l) => l && !l.startsWith("127."));
  assert.deepEqual(listeners, ["10.70.0.20:4873"], r.stdout);
});

test("the builder listens on 10.70.0.10:4200, and on loopback (its healthcheck and test hook) only besides", { skip: skipUnless("builder") }, async () => {
  const r = await compose("exec", "-T", "builder", "node", "-e", LISTENERS);
  const listeners = r.stdout.trim().split("\n").filter((l) => l && !l.startsWith("127.0.0.11:")).sort();
  assert.deepEqual(listeners, ["10.70.0.10:4200", "127.0.0.1:4200"], r.stdout);
});

// Review Focus 1's process checks run through each service's own test hook, which its task adds.
/** prefs' processes, from /proc: pid, command line (NULs as spaces) and environment variable names. */
const PROCS = `for (const p of require("fs").readdirSync("/proc").filter((d) => /^\\d+$/.test(d))) { try { const f = (n) => require("fs").readFileSync("/proc/" + p + "/" + n, "utf8").split("\\0").filter(Boolean); const env = f("environ"); console.log(JSON.stringify({ pid: Number(p), cmd: f("cmdline").join(" "), env: env.map((e) => e.split("=")[0]), nodeOptions: (env.find((e) => e.startsWith("NODE_OPTIONS=")) ?? "").slice(13) })); } catch {} }`;
async function prefsProcs(): Promise<{ pid: number; cmd: string; env: string[]; nodeOptions: string }[]> {
  const r = await compose("exec", "-T", "prefs", "node", "-e", PROCS);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { pid: number; cmd: string; env: string[]; nodeOptions: string });
}

// A payload runs as the same user as the service, so it could signal the server: SIGUSR1 would switch on Node's
// inspector there (and with it everything the server holds). The server runs with --disable-sigusr1.
test("prefs: the server runs with --disable-sigusr1, and a SIGUSR1 sent to it opens no inspector and harms nothing", { skip: skipUnless("prefs"), timeout: 60_000 }, async () => {
  const server = (await prefsProcs()).find((p) => p.cmd.endsWith("targets/prefs/src/server.ts"));
  assert.ok(server, "the server runs");
  assert.match(server.cmd, /^node --disable-sigusr1 targets\/prefs\/src\/server\.ts$/);
  const kill = await compose("exec", "-T", "prefs", "node", "-e", `process.kill(${server.pid}, "SIGUSR1")`);
  assert.equal(kill.code, 0, kill.stderr);
  await new Promise((r) => setTimeout(r, 1_000));
  // 127.0.0.11 is Docker's embedded DNS resolver, which lives in every container's network namespace.
  const listeners = (await compose("exec", "-T", "prefs", "node", "-e", LISTENERS)).stdout.trim().split("\n").filter((l) => l && !l.startsWith("127.0.0.11:"));
  assert.deepEqual(listeners, ["10.68.0.21:4300"], "no inspector port (9229), only the service's own");
  assert.ok((await prefsProcs()).some((p) => p.pid === server.pid), "the server still runs");
  await waitHealthy("prefs", 15_000);
});

// No lesson fence can do this (nodeser.py runs `id` or `hostname` only): the test builds its own payload, a function
// that runs `sleep 30`, and sends it as a Vulnerable cookie through the portal, as any page would.
test("prefs: a `sleep 30` read is gone after the 3 s timeout with its whole process group, no orphan left; the read's environment is PATH and HOME only (and what it starts, Node's permission flags)", { skip: skipUnless("prefs"), timeout: 60_000 }, async () => {
  const sleep = Buffer.from(JSON.stringify({ theme: "_$$ND_FUNC$$_function(){require('child_process').execFileSync('sleep',['30']);return 'light'}()", lang: "sv" })).toString("base64");
  const page = fetch(`${ORIGINS.portal}/v/insecure-deserialization/vulnerable/login`, { headers: { cookie: `nordvik_prefs=${sleep}` }, signal: AbortSignal.timeout(30_000) });
  // While it runs: the read child and its sleep, with nothing of the portal's or the service's environment.
  let during: Awaited<ReturnType<typeof prefsProcs>> = [];
  for (let i = 0; i < 20 && !during.some((p) => p.cmd === "sleep 30"); i++) {
    await new Promise((r) => setTimeout(r, 100));
    during = await prefsProcs();
  }
  const child = during.find((p) => p.cmd.includes("read-child.ts"));
  const sleeper = during.find((p) => p.cmd === "sleep 30");
  assert.ok(child && sleeper, `the read and its sleep run: ${JSON.stringify(during)}`);
  assert.match(child.cmd, /--permission --allow-fs-read=\/app --allow-fs-read=\/opt\/prefs-vendor --allow-child-process \/app\/targets\/prefs\/src\/read-child\.ts vulnerable$/);
  assert.deepEqual([...child.env].sort(), ["HOME", "PATH"], `the read: ${child.env.join(" ")}`);
  // What the read starts gets one more: Node's permission model hands its own flags on to child processes in
  // NODE_OPTIONS (so a node started by the payload runs under the same model). Nothing of the service's.
  assert.deepEqual([...sleeper.env].sort(), ["HOME", "NODE_OPTIONS", "PATH"], `the sleep: ${sleeper.env.join(" ")}`);
  assert.match(sleeper.nodeOptions, /--permission/, sleeper.nodeOptions);
  assert.doesNotMatch(sleeper.nodeOptions, /DB_|PORTAL|TRACE|TLS/, sleeper.nodeOptions);
  const res = await page;
  assert.equal(res.status, 200);
  await res.text();
  await new Promise((r) => setTimeout(r, 300));
  const after = await prefsProcs();
  assert.ok(!after.some((p) => p.cmd === "sleep 30" || p.cmd.includes("read-child.ts")), `nothing of the read is left: ${JSON.stringify(after.map((p) => p.cmd))}`);
  const server = after.find((p) => p.cmd.endsWith("targets/prefs/src/server.ts"));
  assert.ok(server, "the service itself still runs");
  assert.ok(!server.env.some((n) => /^(DB_|PORTAL|TRACE|TLS)/.test(n)), `the service's own environment holds nothing of the portal's: ${server.env.join(" ")}`);
});
/** The builder's processes, from /proc (the same reader as prefs'). */
async function builderProcs(): Promise<{ pid: number; cmd: string; env: string[] }[]> {
  const r = await compose("exec", "-T", "builder", "node", "-e", PROCS);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { pid: number; cmd: string; env: string[] });
}

// The builder's loopback-only hook runs a build whose one step is `sh -c "sleep 90 & sleep 90; wait"`: no recipe and no
// npm, only the build's own bounds. Meanwhile the Deploy page's build is refused as busy.
test("builder: a build past 60 s (its test hook's `sleep 90`) is killed with its process group, no orphan left; its environment is exactly PATH, HOME, npm_config_cache and DEPLOY_TOKEN; a second build meanwhile is 409", { skip: skipUnless("builder"), timeout: 120_000 }, async () => {
  const server = (await builderProcs()).find((p) => p.cmd.endsWith("targets/builder/src/server.ts"));
  assert.ok(server, "the server runs");
  assert.match(server.cmd, /^node --disable-sigusr1 targets\/builder\/src\/server\.ts$/);
  const started = Date.now();
  const hook = compose("exec", "-T", "builder", "node", "-e", "fetch('http://127.0.0.1:4200/__test/slow-build',{method:'POST'}).then(async r=>console.log(r.status+'\\n'+await r.text()))");
  let during: Awaited<ReturnType<typeof builderProcs>> = [];
  for (let i = 0; i < 50 && during.filter((p) => p.cmd === "sleep 90").length < 2; i++) {
    await new Promise((r) => setTimeout(r, 100));
    during = await builderProcs();
  }
  const sleepers = during.filter((p) => p.cmd === "sleep 90");
  const shell = during.find((p) => p.cmd === "sh -c sleep 90 & sleep 90; wait");
  assert.equal(sleepers.length, 2, `the build's step and its child run: ${JSON.stringify(during.map((p) => p.cmd))}`);
  assert.ok(shell, "the step's shell runs");
  assert.deepEqual([...shell.env].sort(), ["DEPLOY_TOKEN", "HOME", "PATH", "npm_config_cache"], `the step: ${shell.env.join(" ")}`);
  // What the step starts gets one more: the shell exports its PWD. Nothing of the server's.
  for (const p of sleepers) assert.deepEqual([...p.env].sort(), ["DEPLOY_TOKEN", "HOME", "PATH", "PWD", "npm_config_cache"], `${p.cmd}: ${p.env.join(" ")}`);
  assert.ok(!server.env.some((n) => n === "DEPLOY_TOKEN"), "the server's own environment has no deploy token");
  // One build at a time: the intranet's own call, and the Deploy page.
  const busy = await buildFrom("intranet", "vulnerable");
  assert.equal(busy.status, 409);
  assert.equal(busy.body, "A build is already running.\n");
  const page = await fetch(`${ORIGINS.intranet}/v/dependency-confusion/vulnerable/deploy`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "branch=main", signal: AbortSignal.timeout(20_000) });
  assert.equal(page.status, 409);
  assert.match(await page.text(), /A build is already running\. Try again in a moment\./);
  const r = await hook;
  const took = Date.now() - started;
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^200\n\$ sh -c sleep 90 & sleep 90; wait\nBuild stopped after 60\.0 s: a build may run for at most 60\.0 s\.\n/);
  assert.ok(took >= 59_000 && took < 75_000, `stopped at the limit: ${took} ms`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const after = await builderProcs();
  assert.ok(!after.some((p) => p.cmd.startsWith("sleep") || p.cmd.startsWith("sh -c")), `nothing of the build is left: ${JSON.stringify(after.map((p) => p.cmd))}`);
  assert.equal((await compose("exec", "-T", "builder", "sh", "-c", "ls -A /tmp")).stdout.trim(), "", "its folder is gone");
  await waitHealthy("builder", 15_000);
});
// The builder's other loopback-only hook: a build whose one step starts a fork loop in a new session (out of the step's
// group, as an install script could: a `sleep 300` orphan every 50 ms) and ends. The sweep stops the loop and its
// orphans, then kills them; the next build runs (the sweep left nothing, so it does not refuse).
test("builder: a step that leaves a fork loop in a new session: nothing of it is left after the build, and the next build runs", { skip: skipUnless("builder"), timeout: 60_000 }, async () => {
  for (const run of [1, 2]) {
    const r = await compose("exec", "-T", "builder", "node", "-e", "fetch('http://127.0.0.1:4200/__test/escape-build',{method:'POST'}).then(async r=>console.log(r.status+'\\n'+await r.text()))");
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^200\n\$ sh -c setsid sh -c .*\nleft a process behind\nBuild succeeded in /, `run ${run}`);
  }
  const after = await builderProcs();
  assert.ok(!after.some((p) => p.cmd === "sleep 300" || p.cmd.includes("while :")), `nothing of the build is left: ${JSON.stringify(after.map((p) => p.cmd))}`);
  assert.equal((await compose("exec", "-T", "builder", "sh", "-c", "ls -A /tmp")).stdout.trim(), "", "its folder is gone");
  await waitHealthy("builder", 15_000);
});
/** The agent's processes, from /proc (the same reader as prefs'). */
async function agentProcs(): Promise<{ pid: number; cmd: string; env: string[] }[]> {
  const r = await compose("exec", "-T", "agent", "node", "-e", PROCS);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { pid: number; cmd: string; env: string[] });
}

test("the agent listens on 10.68.0.22:4400 (its health only), and on loopback (its hooks) besides", { skip: skipUnless("agent") }, async () => {
  const r = await compose("exec", "-T", "agent", "node", "-e", LISTENERS);
  const listeners = r.stdout.trim().split("\n").filter((l) => l && !l.startsWith("127.0.0.11:")).sort();
  assert.deepEqual(listeners, ["10.68.0.22:4400", "127.0.0.1:4400"], r.stdout);
  // From the presenter's network neighbour, the attacker box: /healthz answers, the hooks do not exist there.
  const from = (path: string, method: string) => compose("exec", "-T", "attacker", "curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-X", method, `http://10.68.0.22:4400${path}`);
  assert.equal((await from("/healthz", "GET")).stdout, "200");
  for (const path of ["/__reset", "/__test/slow-install"]) assert.equal((await from(path, "POST")).stdout, "404", path);
});

// The agent's loopback-only hook runs an install.sh of `env`, then `sleep 30 &`, `sleep 30` and `wait`: no package and
// no download, only the install's own bounds (R7).
test("agent: a `sleep 30` install.sh (its test hook) is killed at 10 s with its process group, no orphan left; the install's environment is PATH and HOME only", { skip: skipUnless("agent"), timeout: 60_000 }, async () => {
  const agent = (await agentProcs()).find((p) => p.cmd.endsWith("targets/agent/src/start.ts"));
  assert.ok(agent, "the agent runs");
  assert.match(agent.cmd, /^node --disable-sigusr1 targets\/agent\/src\/start\.ts$/);
  const started = Date.now();
  const hook = compose("exec", "-T", "agent", "node", "-e", "fetch('http://127.0.0.1:4400/__test/slow-install',{method:'POST'}).then(async r=>console.log(r.status+'\\n'+await r.text()))");
  let during: Awaited<ReturnType<typeof agentProcs>> = [];
  for (let i = 0; i < 50 && during.filter((p) => p.cmd === "sleep 30").length < 2; i++) {
    await new Promise((r) => setTimeout(r, 100));
    during = await agentProcs();
  }
  const sleepers = during.filter((p) => p.cmd === "sleep 30");
  const shell = during.find((p) => p.cmd === "sh install.sh");
  assert.equal(sleepers.length, 2, `the script and its background sleep run: ${JSON.stringify(during.map((p) => p.cmd))}`);
  assert.ok(shell, "the script's shell runs");
  assert.deepEqual([...shell.env].sort(), ["HOME", "PATH"], `install.sh: ${shell.env.join(" ")}`);
  const r = await hook;
  const took = Date.now() - started;
  assert.equal(r.code, 0, r.stderr);
  const [status, body] = [r.stdout.split("\n")[0], r.stdout.slice(r.stdout.indexOf("\n") + 1)];
  assert.equal(status, "200");
  const result = JSON.parse(body) as { code: number | null; log: string; ms: number };
  assert.equal(result.code, null, "stopped, not ended");
  assert.ok(result.ms >= 9_900 && result.ms < 12_000, `stopped at 10 s: ${result.ms} ms`);
  assert.ok(took < 20_000, `the hook answered in ${took} ms`);
  // `env` printed the script's environment: PATH, HOME and what sh itself exports (PWD), nothing of the agent's.
  const names = result.log.split("\n").filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map((l) => l.split("=")[0]!).sort();
  assert.deepEqual(names.filter((n) => n !== "PWD"), ["HOME", "PATH"], result.log);
  assert.doesNotMatch(result.log, /AGENT_|portal|BEGIN|TOKEN/, result.log);
  assert.match(result.log, /\[install\.sh was stopped after 10 s\.\]\n$/);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const after = await agentProcs();
  assert.ok(!after.some((p) => p.cmd === "sleep 30" || p.cmd === "sh install.sh"), `nothing of the install is left: ${JSON.stringify(after.map((p) => p.cmd))}`);
  await waitHealthy("agent", 15_000);
});
