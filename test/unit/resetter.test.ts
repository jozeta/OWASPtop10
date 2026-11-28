import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createDockerApi } from "../../resetter/src/docker.ts";
import type { ContainerRef, DockerApi } from "../../resetter/src/docker.ts";
import { BusyError, NotResettableError, createResetter } from "../../resetter/src/reset.ts";
import { createResetServer, parseListen } from "../../resetter/src/http.ts";

const PROJECT = "owasptop10";
const BASE = ["nordvik.resettable=true", `com.docker.compose.project=${PROJECT}`];
const ID = (n: number) => String(n).repeat(64).slice(0, 64);

interface Fake extends DockerApi {
  lists: string[][];
  restarts: string[];
  log: string[];
}

/** A fake Docker API holding `containers` (service name → ids), recording every call. */
function fakeDocker(
  containers: Record<string, string[]>,
  opts: { gate?: Promise<void>; ready?: (id: string) => boolean; dependsOn?: Record<string, string[]> } = {},
): Fake {
  const fake: Fake = {
    lists: [],
    restarts: [],
    log: [],
    async listContainers(labels) {
      fake.lists.push(labels);
      fake.log.push(`list ${labels.join(",")}`);
      const svcLabel = labels.find((l) => l.startsWith("com.docker.compose.service="));
      const only = svcLabel?.split("=")[1];
      const out: ContainerRef[] = [];
      for (const [service, ids] of Object.entries(containers)) {
        if (only && service !== only) continue;
        for (const id of ids) out.push(opts.dependsOn?.[service] ? { id, service, dependsOn: opts.dependsOn[service] } : { id, service });
      }
      return out;
    },
    async restart(id) {
      await opts.gate;
      fake.restarts.push(id);
      fake.log.push(`restart ${id}`);
    },
    async isReady(id) {
      fake.log.push(`ready? ${id}`);
      return opts.ready ? opts.ready(id) : true;
    },
    async ping() {},
  };
  return fake;
}

test("reset(['shop']) lists with the resettable, project and service labels and restarts that id", async () => {
  const docker = fakeDocker({ shop: [ID(1)], mysql: [ID(2)] });
  const r = createResetter(docker, { project: PROJECT, pollMs: 1 });
  assert.deepEqual(await r.reset(["shop"]), { restarted: ["shop"] });
  assert.deepEqual(docker.lists, [[...BASE, "com.docker.compose.service=shop"]]);
  assert.deepEqual(docker.restarts, [ID(1)]);
});

test("services restart in request order, each one ready before the next", async () => {
  let readyCalls = 0;
  const docker = fakeDocker({ shop: [ID(1)], mysql: [ID(2)] }, { ready: () => ++readyCalls > 1 });
  const r = createResetter(docker, { project: PROJECT, pollMs: 1 });
  assert.deepEqual(await r.reset(["mysql", "shop", "mysql"]), { restarted: ["mysql", "shop"] });
  assert.deepEqual(
    docker.log.filter((l) => !l.startsWith("list")),
    [`restart ${ID(2)}`, `ready? ${ID(2)}`, `ready? ${ID(2)}`, `restart ${ID(1)}`, `ready? ${ID(1)}`],
  );
});

test("a service that never becomes ready fails the reset", async () => {
  const docker = fakeDocker({ mysql: [ID(2)], shop: [ID(1)] }, { ready: () => false });
  const r = createResetter(docker, { project: PROJECT, pollMs: 1, readyTimeoutMs: 20 });
  await assert.rejects(r.reset(["mysql", "shop"]), /mysql did not become ready/);
  assert.deepEqual(docker.restarts, [ID(2)], "shop is not restarted while mysql is down");
  assert.equal(r.busy(), false);
});

test("reset(['gateway']) with no labelled match is NotResettableError, and nothing restarts", async () => {
  const docker = fakeDocker({ shop: [ID(1)] });
  const r = createResetter(docker, { project: PROJECT });
  await assert.rejects(r.reset(["shop", "gateway"]), (err: unknown) => {
    assert.ok(err instanceof NotResettableError);
    assert.deepEqual(err.services, ["gateway"]);
    return true;
  });
  assert.deepEqual(docker.restarts, []);
});

test("a container whose service label does not match the request is never restarted", async () => {
  const docker = fakeDocker({});
  docker.listContainers = async () => [{ id: ID(3), service: "attacker" }];
  const r = createResetter(docker, { project: PROJECT });
  await assert.rejects(r.reset(["shop"]), NotResettableError);
  assert.deepEqual(docker.restarts, []);
});

test("reset('all') lists only resettable containers of this project", async () => {
  const docker = fakeDocker({ mysql: [ID(2)], shop: [ID(1)] });
  const r = createResetter(docker, { project: PROJECT, pollMs: 1 });
  assert.deepEqual(await r.reset("all"), { restarted: ["mysql", "shop"] });
  assert.deepEqual(docker.lists, [BASE]);
  assert.deepEqual(docker.restarts, [ID(2), ID(1)]);
});

// CR7: Docker lists containers in no useful order, so {all: true} sorts them by Compose's depends_on
// (the same relationship as the presenter's resetWith): each database before the apps that use it.
test("reset('all') restarts databases before the apps that depend on them, whatever the list order", async () => {
  const docker = fakeDocker(
    { shop: [ID(1)], portal: [ID(3)], intranet: [ID(5)], mysql: [ID(2)], postgres: [ID(4)] },
    { dependsOn: { shop: ["mysql"], portal: ["postgres"] } },
  );
  const r = createResetter(docker, { project: PROJECT, pollMs: 1 });
  const { restarted } = await r.reset("all");
  assert.deepEqual([...restarted].sort(), ["intranet", "mysql", "portal", "postgres", "shop"]);
  const at = (s: string) => restarted.indexOf(s);
  assert.ok(at("mysql") < at("shop"), `mysql before shop: ${restarted.join(", ")}`);
  assert.ok(at("postgres") < at("portal"), `postgres before portal: ${restarted.join(", ")}`);
  const serviceOf: Record<string, string> = { [ID(1)]: "shop", [ID(2)]: "mysql", [ID(3)]: "portal", [ID(4)]: "postgres", [ID(5)]: "intranet" };
  assert.deepEqual(docker.restarts.map((id) => serviceOf[id]), restarted, "restarts follow the same order");
  // A dependency outside the resettable set (or a cycle) never drops a service.
  const odd = fakeDocker({ a: [ID(6)], b: [ID(7)] }, { dependsOn: { a: ["b", "gateway"], b: ["a"] } });
  assert.deepEqual((await createResetter(odd, { project: PROJECT, pollMs: 1 }).reset("all")).restarted.sort(), ["a", "b"]);
});

test("createDockerApi reads each container's Compose depends_on label", async () => {
  const engine = await fakeEngine(() => ({
    status: 200,
    body: [
      { Id: ID(1), Labels: { ...labelsOf("shop"), "com.docker.compose.depends_on": "mysql:service_healthy:false" } },
      { Id: ID(2), Labels: { ...labelsOf("portal"), "com.docker.compose.depends_on": "postgres:service_healthy:false,cache:service_started:true" } },
      { Id: ID(3), Labels: { ...labelsOf("mysql"), "com.docker.compose.depends_on": "" } },
    ],
  }));
  try {
    assert.deepEqual(await createDockerApi(engine.socketPath).listContainers(BASE), [
      { id: ID(1), service: "shop", dependsOn: ["mysql"] },
      { id: ID(2), service: "portal", dependsOn: ["postgres", "cache"] },
      { id: ID(3), service: "mysql" },
    ]);
  } finally {
    await engine.close();
  }
});

test("a concurrent second reset is rejected as busy", async () => {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const docker = fakeDocker({ shop: [ID(1)] }, { gate });
  const r = createResetter(docker, { project: PROJECT, pollMs: 1 });
  const first = r.reset(["shop"]);
  assert.equal(r.busy(), true);
  await assert.rejects(r.reset(["shop"]), BusyError);
  open();
  await first;
  assert.equal(r.busy(), false);
  assert.deepEqual(docker.restarts, [ID(1)]);
});

test("the resetter refuses to start without a project name", () => {
  assert.throws(() => createResetter(fakeDocker({}), { project: "" }), /project/);
});

// ---- createDockerApi against a fake Docker Engine on a unix socket ----

interface Seen { method: string; url: string; body: string }

async function fakeEngine(handler: (req: IncomingMessage, seen: Seen) => { status: number; body?: unknown }) {
  const dir = mkdtempSync(join(tmpdir(), "resetter-"));
  const socketPath = join(dir, "docker.sock");
  const seen: Seen[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const s = { method: req.method ?? "", url: req.url ?? "", body };
      seen.push(s);
      const out = handler(req, s);
      res.statusCode = out.status;
      if (out.body !== undefined) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(out.body));
      } else res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    socketPath,
    seen,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const labelsOf = (service: string, project = PROJECT, resettable = "true") => ({
  "nordvik.resettable": resettable,
  "com.docker.compose.project": project,
  "com.docker.compose.service": service,
});

const filtersOf = (url: string) => {
  const u = new URL(url, "http://docker");
  return { path: u.pathname, all: u.searchParams.get("all"), filters: JSON.parse(u.searchParams.get("filters") ?? "null") as unknown };
};

test("createDockerApi sends exactly the documented list and restart requests", async () => {
  const engine = await fakeEngine((req) => {
    if (req.method === "GET") return { status: 200, body: [{ Id: ID(1), Labels: labelsOf("shop") }] };
    return { status: 204 };
  });
  try {
    const api = createDockerApi(engine.socketPath);
    const labels = [...BASE, "com.docker.compose.service=shop"];
    assert.deepEqual(await api.listContainers(labels), [{ id: ID(1), service: "shop" }]);
    await api.restart(ID(1));
    assert.equal(engine.seen.length, 2);
    const [list, restart] = engine.seen;
    assert.equal(list!.method, "GET");
    assert.deepEqual(filtersOf(list!.url), { path: "/containers/json", all: "true", filters: { label: labels } });
    assert.equal(restart!.method, "POST");
    assert.equal(restart!.url, `/containers/${ID(1)}/restart?t=2`);
    assert.equal(restart!.body, "");
  } finally {
    await engine.close();
  }
});

test("createDockerApi drops listed containers whose labels do not match, so they are never restarted", async () => {
  // An engine (or anything in between) that ignores the filter: none of these may come back.
  const engine = await fakeEngine(() => ({
    status: 200,
    body: [
      { Id: ID(1), Labels: labelsOf("shop", "someone-elses-project") },
      { Id: ID(2), Labels: labelsOf("shop", PROJECT, "false") },
      { Id: ID(3), Labels: { "com.docker.compose.project": PROJECT, "com.docker.compose.service": "shop" } },
      { Id: ID(4), Labels: labelsOf("gateway") },
      { Id: "../../etc", Labels: labelsOf("shop") },
    ],
  }));
  try {
    const r = createResetter(createDockerApi(engine.socketPath), { project: PROJECT });
    await assert.rejects(r.reset(["shop"]), NotResettableError);
    assert.deepEqual(
      engine.seen.map((s) => s.method),
      ["GET"],
      "no restart request was sent",
    );
  } finally {
    await engine.close();
  }
});

test("createDockerApi.isReady asks for a running, healthy (or check-less) container by id", async () => {
  const engine = await fakeEngine(() => ({ status: 200, body: [{ Id: ID(1), Labels: {} }] }));
  try {
    const api = createDockerApi(engine.socketPath);
    assert.equal(await api.isReady(ID(1)), true);
    assert.equal(engine.seen.length, 1);
    assert.equal(engine.seen[0]!.method, "GET");
    assert.deepEqual(filtersOf(engine.seen[0]!.url), {
      path: "/containers/json",
      all: "true",
      filters: { id: [ID(1)], status: ["running"], health: ["healthy", "none"] },
    });
  } finally {
    await engine.close();
  }
});

test("createDockerApi rejects ids that are not container ids, and surfaces engine errors", async () => {
  const engine = await fakeEngine(() => ({ status: 500, body: { message: "boom" } }));
  try {
    const api = createDockerApi(engine.socketPath);
    await assert.rejects(api.restart("../containers/x"), /invalid container id/);
    assert.equal(engine.seen.length, 0);
    await assert.rejects(api.restart(ID(1)), /500/);
    await assert.rejects(api.listContainers(BASE), /500/);
  } finally {
    await engine.close();
  }
});

// ---- the resetter's HTTP surface ----

async function serve(resetter: Parameters<typeof createResetServer>[0]) {
  const server = createResetServer(resetter);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const post = (base: string, body: unknown, path = "/reset") =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("POST /reset maps services, all, not-resettable, busy and bad input", async (t) => {
  // The server logs unexpected failures; keep the test output clean, and check it did log.
  const logged = t.mock.method(console, "error", () => {});
  const calls: (string[] | "all")[] = [];
  let mode: "ok" | "missing" | "busy" | "fail" = "ok";
  const s = await serve({
    busy: () => mode === "busy",
    async reset(services) {
      calls.push(services);
      if (mode === "missing") throw new NotResettableError(["gateway"]);
      if (mode === "busy") throw new BusyError();
      if (mode === "fail") throw new Error("engine down");
      return { restarted: services === "all" ? ["mysql"] : services };
    },
  });
  try {
    let r = await post(s.base, { services: ["mysql", "shop"] });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { restarted: ["mysql", "shop"] });
    r = await post(s.base, { all: true });
    assert.equal(r.status, 200);
    assert.deepEqual(calls, [["mysql", "shop"], "all"]);

    mode = "missing";
    assert.equal((await post(s.base, { services: ["gateway"] })).status, 404);
    mode = "busy";
    assert.equal((await post(s.base, { services: ["shop"] })).status, 409);
    mode = "fail";
    assert.equal((await post(s.base, { services: ["shop"] })).status, 502);
    assert.equal(logged.mock.callCount(), 1, "the unexpected failure was logged");
    mode = "ok";
    calls.length = 0;
    for (const bad of [{}, { services: [] }, { services: "shop" }, { services: ["Shop!"] }, { all: false }, { all: true, services: ["shop"] }, []]) {
      assert.equal((await post(s.base, bad)).status, 400, JSON.stringify(bad));
    }
    const notJson = await fetch(`${s.base}/reset`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    assert.equal(notJson.status, 400);
    const wrongType = await fetch(`${s.base}/reset`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    assert.equal(wrongType.status, 415);
    const big = await post(s.base, { services: ["a".repeat(20_000)] });
    assert.equal(big.status, 413);
    assert.deepEqual(calls, [], "no invalid request reaches the resetter");
  } finally {
    await s.close();
  }
});

test("every other path or method is a 404", async () => {
  const s = await serve({ busy: () => false, reset: async () => ({ restarted: [] }) });
  try {
    assert.equal((await fetch(`${s.base}/reset`)).status, 404);
    assert.equal((await fetch(`${s.base}/`)).status, 404);
    assert.equal((await post(s.base, { all: true }, "/reset/x")).status, 404);
    assert.equal((await post(s.base, { all: true }, "/containers/json")).status, 404);
    assert.equal((await fetch(`${s.base}/reset`, { method: "PUT" })).status, 404);
  } finally {
    await s.close();
  }
});

test("parseListen reads host:port and rejects anything else", () => {
  assert.deepEqual(parseListen(undefined), { host: "10.66.0.20", port: 7000 });
  assert.deepEqual(parseListen("127.0.0.1:0"), { host: "127.0.0.1", port: 0 });
  for (const bad of ["7000", "0.0.0.0", "host:99999", ":7000", "a:b"]) assert.throws(() => parseListen(bad), /RESETTER_LISTEN/, bad);
});
