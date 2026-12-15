// Nordvik's build server (A08 dependency-confusion, R6): IT's Deploy page on the intranet asks it to build
// invoice-export, and shows the build's log. On the `build` network only, at BUILDER_LISTEN (10.70.0.10:4200), behind
// the a08 profile, with no port of its own; the registry it installs from is beside it there (10.70.0.20:4873).
//  - The API (api.ts) answers BUILDER_CLIENTS (the intranet's 10.70.0.13) for builds, FORGE_ADDR (the forge's
//    10.70.0.23) for the CI/CD lab's pipeline runs (run.ts, archives from FORGE_URL), anyone on `build` for /healthz.
//  - A second listener on 127.0.0.1 (inside the container only) answers /healthz and the stack tests' hook
//    `POST /__test/slow-build`: a build whose one step runs `sleep 90` in its own process group (and a child of it),
//    so a test can watch the 60 s limit kill it, and `POST /__test/escape-build`: a build whose one step leaves a
//    fork loop in a new session (a `sleep 300` orphan every 50 ms), so a test can watch the sweep end it. No recipe, no npm, nothing a lesson can reach.
// Each build runs npm in a fresh folder with only PATH, HOME, npm_config_cache and the fake DEPLOY_TOKEN (build.ts):
// an install script runs there as `node`, on `build` only, and its output lands in the log.
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createApi } from "./api.ts";
import { BUILD_BOUNDS, Busy, createBuilder } from "./build.ts";

function fail(message: string): never {
  console.error(`builder: ${message}; refusing to start.`);
  process.exit(1);
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const listen = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(process.env["BUILDER_LISTEN"] ?? "");
if (!listen || listen[1] === "0.0.0.0" || listen[1]!.startsWith("127.")) fail("BUILDER_LISTEN must be <its build IPv4 address>:<port>");
const host = listen[1]!;
const port = Number(listen[2]);
const clients = new Set((process.env["BUILDER_CLIENTS"] ?? "").split(",").map((c) => c.trim()).filter(Boolean));
if (clients.size === 0 || [...clients].some((c) => !IPV4.test(c) || c === "0.0.0.0")) fail("BUILDER_CLIENTS must list the IPv4 addresses that may ask for a build");

// The CI/CD lab (P-F1): pipeline runs come from the forge's build address only, never the intranet, and their archives
// from the forge's build face.
const forgeAddr = process.env["FORGE_ADDR"] ?? "";
if (!IPV4.test(forgeAddr) || forgeAddr === "0.0.0.0") fail("FORGE_ADDR must be the forge's build IPv4 address");
const forgeUrl = process.env["FORGE_URL"] ?? "";
if (!/^http:\/\/\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(forgeUrl)) fail("FORGE_URL must be http://<the forge's build IPv4 address>:<port>");

const builder = createBuilder({ ...BUILD_BOUNDS, root: "/tmp" });
const limits = { maxHeaderSize: 8 * 1024, requestTimeout: 120_000, headersTimeout: 5_000 };

createServer(limits, createApi({ builder, clients, runClients: new Set([forgeAddr]), forgeUrl })).listen(port, host, () => console.log(`builder on ${host}:${port}`));

/** The test hook's one step: a process group that would sleep 90 s, with a child of its own. */
const SLOW = ["sh", "-c", "sleep 90 & sleep 90; wait"];
/** The other hook's one step: it leaves a fork loop in a new session (out of the step's group), then ends. */
const ESCAPE = ["sh", "-c", "setsid sh -c 'while :; do (sleep 300 &); sleep 0.05; done' </dev/null >/dev/null 2>&1 & sleep 1; echo left a process behind"];

function local(req: IncomingMessage, res: ServerResponse): void {
  const send = (status: number, body: string) => {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end(body);
  };
  const path = (req.url ?? "").split("?")[0];
  if (path === "/healthz" && req.method === "GET") return send(200, "ok\n");
  const hook = path === "/__test/slow-build" ? SLOW : path === "/__test/escape-build" ? ESCAPE : undefined;
  if (hook && req.method === "POST") {
    builder
      .build("test", { "package.json": "{}\n" }, [hook])
      .then((r) => send(200, r.log))
      .catch((err: unknown) => (err instanceof Busy ? send(409, `${err.message}\n`) : send(500, "Something went wrong.\n")));
    return;
  }
  send(404, "Not found\n");
}
createServer(limits, local).listen(port, "127.0.0.1");
