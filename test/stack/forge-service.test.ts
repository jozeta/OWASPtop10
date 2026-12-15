// CI/CD lab, Task 2: Nordvik Git (the forge) in the running stack. Its container is bounded and on its two networks
// only; the attacker box clones and pushes over 10.68.0.23 with an account, and a branch push opens its pull request,
// which the intranet reads on the build face's API; the attacker can reach neither 10.70.0.23 nor the builder; a push
// over 256 KiB is refused. Uses the test-only variant forge-selftest (P-F15). Run with the cicd profile up:
// `docker compose --profile a06 --profile a08 --profile a09 --profile ai --profile cicd up -d --build --wait`.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ORIGINS, compose, inAttacker, requireService, serviceRunning, waitHealthy } from "./helpers.ts";
import { SELFTEST_PASSWORD, SELFTEST_USER } from "../../targets/forge/src/variants/forge-selftest/index.ts";

const run = promisify(execFile);
const project = process.env["COMPOSE_PROJECT_NAME"] ?? "owasptop10";
const nordvik = `${project}_nordvik`;
const build = `${project}_build`;
const REPO = `http://${SELFTEST_USER}:${SELFTEST_PASSWORD}@10.68.0.23:3000/forge-selftest/vulnerable.git`;
const WORK = "~/forge-service-test";

/** The forge's loopback reset: every repository and store back to the seed. */
async function resetForge(): Promise<void> {
  const r = await compose("exec", "-T", "forge", "node", "-e", "fetch('http://127.0.0.1:3000/__reset',{method:'POST'}).then(r=>r.text()).then(t=>process.exit(t==='ok'?0:1),()=>process.exit(1))");
  assert.equal(r.code, 0, `the forge's reset failed: ${r.stdout}${r.stderr}`);
}

/** A GET from the intranet (php, as www-data, its build address): "<status> <body>". */
async function fromIntranet(url: string): Promise<{ status: number; body: string }> {
  const r = await compose("exec", "-T", "intranet", "php", "-r", `$c=stream_context_create(["http"=>["timeout"=>5,"ignore_errors"=>true]]); $b=@file_get_contents(${JSON.stringify(url)},false,$c); echo (explode(" ",$http_response_header[0]??"x 0")[1]??"0")."\\n".($b===false?"":$b);`);
  const [status = "0", ...rest] = r.stdout.split("\n");
  return { status: Number(status), body: rest.join("\n") };
}

before(async () => {
  await requireService("forge");
  await resetForge();
});
after(async () => {
  await inAttacker([`rm -rf ${WORK}`]);
  if (await serviceRunning("forge")) await resetForge();
});

interface Inspected {
  Config: { User: string; Labels: Record<string, string> };
  HostConfig: { Memory: number; PidsLimit: number | null; ReadonlyRootfs: boolean; CapAdd: string[] | null; CapDrop: string[] | null; SecurityOpt: string[] | null; PortBindings: Record<string, unknown> | null };
  NetworkSettings: { Networks: Record<string, { IPAddress?: string }> };
}

test("the forge is read-only, node, capability-free, resettable, bounded (192 MiB, 64 processes), at 10.68.0.23 and 10.70.0.23, with no default route and no forwarding", async () => {
  const [id] = (await compose("ps", "-q", "forge")).stdout.trim().split("\n").filter(Boolean);
  const c = (JSON.parse((await run("docker", ["inspect", id!])).stdout) as Inspected[])[0]!;
  assert.equal(c.HostConfig.ReadonlyRootfs, true);
  assert.equal(c.Config.User, "node");
  assert.deepEqual(c.HostConfig.CapDrop, ["ALL"]);
  assert.ok(!c.HostConfig.CapAdd?.length);
  assert.ok(c.HostConfig.SecurityOpt?.includes("no-new-privileges:true"));
  assert.ok(!Object.keys(c.HostConfig.PortBindings ?? {}).length, "publishes nothing");
  assert.equal(c.Config.Labels["nordvik.resettable"], "true");
  assert.equal(c.HostConfig.Memory, 192 * 1024 ** 2);
  assert.equal(c.HostConfig.PidsLimit, 64);
  assert.deepEqual(Object.keys(c.NetworkSettings.Networks).sort(), [build, nordvik].sort());
  assert.equal(c.NetworkSettings.Networks[nordvik]?.IPAddress, "10.68.0.23");
  assert.equal(c.NetworkSettings.Networks[build]?.IPAddress, "10.70.0.23");
  const routes = (await compose("exec", "-T", "forge", "cat", "/proc/net/route")).stdout.trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)[1]);
  assert.deepEqual([...routes].sort(), ["0000440A", "0000460A"].sort(), "only its two /24s: 10.68.0.0 and 10.70.0.0");
  assert.equal((await compose("exec", "-T", "forge", "cat", "/proc/sys/net/ipv4/ip_forward")).stdout.trim(), "0");
});

test("the forge listens on 10.68.0.23:3000, 10.70.0.23:3000 and loopback only; git is 2.39 and the seed is read-only", async () => {
  const LISTENERS = `for (const l of require("fs").readFileSync("/proc/net/tcp","utf8").split("\\n").slice(1)) { const p = l.trim().split(/\\s+/); if (p[3] === "0A") console.log(p[1].split(":")[0].match(/../g).reverse().map((h) => parseInt(h, 16)).join(".") + ":" + parseInt(p[1].split(":")[1], 16)); }`;
  const r = await compose("exec", "-T", "forge", "node", "-e", LISTENERS);
  const listeners = r.stdout.trim().split("\n").filter((l) => l && !l.startsWith("127.0.0.11:")).sort();
  assert.deepEqual(listeners, ["10.68.0.23:3000", "10.70.0.23:3000", "127.0.0.1:3000"], r.stdout);
  assert.match((await compose("exec", "-T", "forge", "git", "--version")).stdout, /^git version 2\.39\./);
  const seed = await compose("exec", "-T", "forge", "sh", "-c", "touch /opt/forge-seed/x 2>/dev/null && echo writable || echo read-only; ls /opt/forge-seed | wc -l; ls -ld /opt/forge-seed | cut -d' ' -f3");
  assert.deepEqual(seed.stdout.trim().split("\n").map((l) => l.trim()), ["read-only", "15", "root"]);
});

test("the attacker clones over 10.68.0.23 with the account, pushes a branch, and the intranet's API shows its pull request", async () => {
  const r = await inAttacker([
    `rm -rf ${WORK} && git clone -q ${REPO} ${WORK} && cd ${WORK}`,
    "git checkout -q -b fix-typo",
    "printf '# status-site\\n\\nFixed a typo.\\n' > README.md",
    "git commit -q -am 'Fix a typo in the README'",
    "git --no-pager log -1 --format='author %an <%ae>'",
    "git push -q origin fix-typo && echo pushed",
    "git rev-parse HEAD",
  ]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.deepEqual(lines.slice(0, 2), ["author kali <kali@attacker.example>", "pushed"]);
  const sha = lines[2]!;
  const pulls = await fromIntranet("http://10.70.0.23:3000/api/forge-selftest/vulnerable/pulls");
  assert.equal(pulls.status, 200, pulls.body);
  const body = JSON.parse(pulls.body) as { pulls: { id: number; branch: string; head: string; title: string; author: string; state: string }[] };
  assert.deepEqual(body.pulls.map((p) => [p.id, p.branch, p.head, p.title, p.author, p.state]).slice(1), [[2, "fix-typo", sha, "Fix a typo in the README", "selftest", "open"]], "after the seeded one");
  const refs = JSON.parse((await fromIntranet("http://10.70.0.23:3000/api/forge-selftest/vulnerable/refs")).body) as { refs: { name: string }[] };
  assert.deepEqual(refs.refs.map((x) => x.name), ["refs/heads/fix-typo", "refs/heads/main"]);
  // A refused ref is git's own [remote rejected] line in the attacker's terminal.
  const locked = await inAttacker([`cd ${WORK} && git checkout -q -b locked && git push origin locked 2>&1; echo EXIT $?`]);
  assert.match(locked.stdout, /! \[remote rejected\] +locked -> locked \(locked is a protected branch\)/, locked.stdout);
  assert.match(locked.stdout, /EXIT 1/);
});

test("without an account the attacker's clone fails at once (no prompt), and the git face serves no API, archive or dumb path", async () => {
  const t0 = Date.now();
  const r = await inAttacker(["rm -rf ~/forge-anon && git clone -q http://10.68.0.23:3000/forge-selftest/vulnerable.git ~/forge-anon 2>&1; echo EXIT $?"]);
  assert.match(r.stdout, /EXIT 128/, r.stdout);
  assert.match(r.stdout, /terminal prompts disabled|could not read Username/, r.stdout);
  assert.ok(Date.now() - t0 < 15_000, "no prompt waited");
  const paths = ["/api/forge-selftest/vulnerable/refs", "/archive/forge-selftest/vulnerable/0000000000000000000000000000000000000000.tar", "/forge-selftest/vulnerable.git/HEAD", "/__reset"];
  const codes = await inAttacker(paths.map((p) => `curl -s -o /dev/null -w '%{http_code}\\n' -m 5 -u ${SELFTEST_USER}:${SELFTEST_PASSWORD} http://10.68.0.23:3000${p}`));
  assert.deepEqual(codes.stdout.trim().split("\n"), ["404", "404", "404", "404"]);
});

test("the attacker reaches neither the forge's build face (10.70.0.23) nor the builder (10.70.0.10): no route to build", async () => {
  const r = await inAttacker([
    "curl -s --connect-timeout 3 -m 4 -o /dev/null http://10.70.0.23:3000/healthz; echo FORGE $?",
    "curl -s --connect-timeout 3 -m 4 -o /dev/null http://10.70.0.10:4200/healthz; echo BUILDER $?",
  ]);
  assert.match(r.stdout, /FORGE (7|28)\b/, r.stdout);
  assert.match(r.stdout, /BUILDER (7|28)\b/, r.stdout);
  for (const ip of ["10.70.0.23", "10.70.0.10"]) {
    const route = await compose("exec", "-T", "attacker", "ip", "-4", "route", "get", ip);
    assert.notEqual(route.code, 0, `the attacker has a route to ${ip}: ${route.stdout}`);
  }
});

test("a push over 256 KiB is refused and leaves the repository as it was", async () => {
  const r = await inAttacker([
    `rm -rf ${WORK}-big && git clone -q ${REPO.replace("vulnerable", "naive")} ${WORK}-big && cd ${WORK}-big`,
    "git checkout -q -b big && head -c 307200 /dev/urandom > big.bin && git add big.bin && git commit -q -m 'Add a big file'",
    "git push origin big 2>&1; echo EXIT $?",
    `rm -rf ${WORK}-big`,
  ]);
  assert.match(r.stdout, /413/, r.stdout);
  assert.doesNotMatch(r.stdout, /EXIT 0/, r.stdout);
  const refs = JSON.parse((await fromIntranet("http://10.70.0.23:3000/api/forge-selftest/naive/refs")).body) as { refs: { name: string }[] };
  assert.deepEqual(refs.refs.map((x) => x.name), ["refs/heads/main"]);
});

test("the build face: the API answers the intranet only, archives the builder only; forge-health.php says it runs", async () => {
  const main = (JSON.parse((await fromIntranet("http://10.70.0.23:3000/api/forge-selftest/fixed/refs")).body) as { refs: { name: string; sha: string }[] }).refs.find((x) => x.name === "refs/heads/main")!.sha;
  assert.equal((await fromIntranet(`http://10.70.0.23:3000/archive/forge-selftest/fixed/${main}.tar`)).status, 403, "the intranet gets no archive");
  if (await serviceRunning("builder")) {
    // The builder reaches the archive route, but gets a commit only while a pipeline builds it (Task 3; forge-pipelines.test.ts).
    const r = await compose("exec", "-T", "builder", "node", "-e", `fetch("http://10.70.0.23:3000/archive/forge-selftest/fixed/${main}.tar").then(async r=>console.log(r.status, await r.text()))`);
    assert.equal(r.stdout.trim(), "403 No pipeline is building this commit.", r.stdout + r.stderr);
    const api = await compose("exec", "-T", "builder", "node", "-e", `fetch("http://10.70.0.23:3000/api/forge-selftest/fixed/refs").then(r=>console.log(r.status))`);
    assert.equal(api.stdout.trim(), "403", "the builder reads no API (P-F9)");
  }
  const health = await fetch(`${ORIGINS.intranet}/forge-health.php`, { signal: AbortSignal.timeout(5000) });
  assert.equal(health.status, 200);
  assert.equal(await health.text(), "ok");
});

test("the intranet's Reset (resetsWith) puts the forge back to the seed: refs, pull requests, pipelines, the release and the audit log", { timeout: 600_000 }, async () => {
  const api = (path: string) => fromIntranet(`http://10.70.0.23:3000/api/forge-selftest/vulnerable/${path}`);
  const seedRelease = (JSON.parse((await api("release")).body) as { release: { ref: string; actor: string } }).release;
  const r = await inAttacker([
    `rm -rf ${WORK}-reset && git clone -q ${REPO} ${WORK}-reset && cd ${WORK}-reset`,
    "git checkout -q -b before-reset && printf 'changed\\n' > README.md && git commit -q -am 'Change before the Reset'",
    "git push -q origin before-reset && echo pushed",
    `rm -rf ${WORK}-reset`,
  ], 150_000);
  assert.match(r.stdout, /pushed/, r.stdout + r.stderr);
  assert.ok((JSON.parse((await api("pulls")).body) as { pulls: unknown[] }).pulls.length > 1, "the push opened a pull request beside the seeded one");
  assert.ok((JSON.parse((await api("pipelines")).body) as { pipelines: unknown[] }).pipelines.length > 0, "the push ran a pipeline");
  assert.ok((JSON.parse((await api("audit")).body) as { lines: unknown[] }).lines.length > 0, "the selftest audits each update");

  const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGINS.presenter },
    body: JSON.stringify({ scope: { kind: "service", name: "intranet" } }),
    signal: AbortSignal.timeout(300_000),
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  assert.ok((JSON.parse(text) as { restarted: string[] }).restarted.includes("forge"), text);
  await waitHealthy("intranet", 90_000);
  await waitHealthy("forge", 90_000);

  const refs = JSON.parse((await api("refs")).body) as { refs: { name: string }[] };
  assert.deepEqual(refs.refs.map((x) => x.name), ["refs/heads/main"]);
  assert.deepEqual((JSON.parse((await api("pulls")).body) as { pulls: { title: string; state: string }[] }).pulls.map((p) => [p.title, p.state]), [["Add the status site", "merged"]], "the seeded history only");
  assert.deepEqual((JSON.parse((await api("pipelines")).body) as { pipelines: unknown[] }).pipelines, []);
  assert.deepEqual(JSON.parse((await api("audit")).body), { lines: [], alerts: [] });
  const release = (JSON.parse((await api("release")).body) as { release: { ref: string; actor: string } }).release;
  assert.deepEqual([release.ref, release.actor], [seedRelease.ref, seedRelease.actor]);
});
