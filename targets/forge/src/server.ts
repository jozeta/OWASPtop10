// Nordvik Git, the CI/CD lab's forge (rulings S-1, P-F9): Nordvik's internal git server, behind the cicd profile, with
// no port of its own. Its three faces are three listeners (api.ts):
//  - FORGE_NORDVIK_LISTEN (10.68.0.23:3000): git smart HTTP, where the attacker box clones and pushes, and the release
//    job's deploy API.
//  - FORGE_BUILD_LISTEN (10.70.0.23:3000): archives for FORGE_ARCHIVE_CLIENTS (the builder) and the read-only JSON API
//    for FORGE_API_CLIENTS (the intranet's IT pages). A push's pipelines run on the build server at BUILDER_URL.
//  - 127.0.0.1:3000 inside the container: the healthcheck and the stack tests' reset.
// The repositories are copied from the read-only seed (/opt/forge-seed, made at image build) to /tmp at every start,
// so a Reset (a restart) puts them back; the pull requests, pipelines, releases and audit lines live in memory.
import { createServer } from "node:http";
import { Forge } from "./forge.ts";
import { createBuildFace, createLocalFace, createNordvikFace } from "./api.ts";
import { FORGE_VARIANTS } from "./variants/index.ts";
import { builderClient, runPushPipelines } from "./pipelines.ts";

function fail(message: string): never {
  console.error(`forge: ${message}; refusing to start.`);
  process.exit(1);
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** host:port of a non-loopback, non-wildcard IPv4 address. */
function listenOf(name: string): [string, number] {
  const m = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(process.env[name] ?? "");
  if (!m || m[1] === "0.0.0.0" || m[1]!.startsWith("127.")) fail(`${name} must be <an IPv4 address of this container>:<port>`);
  return [m[1]!, Number(m[2])];
}
function clientsOf(name: string): Set<string> {
  const set = new Set((process.env[name] ?? "").split(",").map((c) => c.trim()).filter(Boolean));
  if (set.size === 0 || [...set].some((c) => !IPV4.test(c) || c === "0.0.0.0")) fail(`${name} must list IPv4 addresses`);
  return set;
}

const [nordvikHost, nordvikPort] = listenOf("FORGE_NORDVIK_LISTEN");
const [buildHost, buildPort] = listenOf("FORGE_BUILD_LISTEN");
const apiClients = clientsOf("FORGE_API_CLIENTS");
const archiveClients = clientsOf("FORGE_ARCHIVE_CLIENTS");
const builderUrl = process.env["BUILDER_URL"] ?? "";
if (!/^http:\/\/\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(builderUrl)) fail("BUILDER_URL must be http://<the build server's IPv4 address>:<port>");

const forge = new Forge({ root: "/tmp/forge/repos", seedRoot: "/opt/forge-seed", variants: FORGE_VARIANTS });
await forge.start();
// Each push's pipelines, run on the build server before the push is answered (pipelines.ts).
const builder = builderClient(builderUrl);
forge.onPushed.push((p) => runPushPipelines(forge, p, builder));

// A push is answered after its pipeline (up to the builder's 60 s, P-F6): the request timeout leaves room for that.
const limits = { maxHeaderSize: 8 * 1024, requestTimeout: 120_000, headersTimeout: 10_000 };
createServer(limits, createNordvikFace(forge)).listen(nordvikPort, nordvikHost, () => console.log(`forge: git on ${nordvikHost}:${nordvikPort}`));
createServer(limits, createBuildFace(forge, { apiClients, archiveClients })).listen(buildPort, buildHost, () => console.log(`forge: API and archives on ${buildHost}:${buildPort}`));
createServer(limits, createLocalFace(forge)).listen(nordvikPort, "127.0.0.1");
