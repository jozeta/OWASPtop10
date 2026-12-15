// CI/CD lab, Task 3: the build server's pipeline runner (P-F1, P-F8). `POST /run` takes a run only from the forge's
// build address, a JSON body of at most 16 KiB naming a lesson, a mode, a commit, at most ten argv steps and the
// secrets the forge sends (their values: the builder keeps no secret table); it fetches the commit's archive from the
// forge, unpacks it refusing `..`, absolute paths and links, runs the steps with exactly PATH, HOME, npm_config_cache
// and the sent secrets, and answers `{exit, log}`. `POST /build/<mode>` (dependency-confusion) is unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILD_BOUNDS, Busy, buildEnv, createBuilder } from "../../targets/builder/src/build.ts";
import type { Builder } from "../../targets/builder/src/build.ts";
import { RUN_BODY_MAX, UnpackRefused, parseRunRequest, unpackTar } from "../../targets/builder/src/run.ts";
import { createApi } from "../../targets/builder/src/api.ts";

const NODE = process.execPath;
const SHA = "a".repeat(40);
const TICKET = "0123456789abcdef".repeat(2);

function withDir(fn: (dir: string) => Promise<void> | void): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "builder-run-"));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

// --- A tar written by hand, so each test names exactly the entries it needs ---

function octal(n: number, width: number): string {
  return `${n.toString(8).padStart(width - 1, "0")}\0`;
}
function header(name: string, o: { type?: string; size?: number; mode?: number; link?: string; prefix?: string } = {}): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, "utf8");
  h.write(octal(o.mode ?? 0o644, 8), 100, "ascii");
  h.write(octal(0, 8), 108, "ascii");
  h.write(octal(0, 8), 116, "ascii");
  h.write(octal(o.size ?? 0, 12), 124, "ascii");
  h.write(octal(0, 12), 136, "ascii");
  h.write("        ", 148, "ascii");
  h.write(o.type ?? "0", 156, "ascii");
  if (o.link) h.write(o.link, 157, 100, "utf8");
  h.write("ustar\0", 257, "ascii");
  h.write("00", 263, "ascii");
  if (o.prefix) h.write(o.prefix, 345, 155, "utf8");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return h;
}
function padded(data: Buffer): Buffer {
  const rest = data.length % 512;
  return rest === 0 ? data : Buffer.concat([data, Buffer.alloc(512 - rest)]);
}
type Entry = { name: string; body?: string; type?: string; mode?: number; link?: string; prefix?: string };
function tar(entries: Entry[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    const body = Buffer.from(e.body ?? "", "utf8");
    parts.push(header(e.name, { type: e.type, size: body.length, mode: e.mode, link: e.link, prefix: e.prefix }));
    if (body.length) parts.push(padded(body));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}
function pax(records: Record<string, string>): string {
  let out = "";
  for (const [k, v] of Object.entries(records)) {
    const rest = ` ${k}=${v}\n`;
    let len = rest.length + 1;
    while (`${len}${rest}`.length !== len) len = `${len}${rest}`.length;
    out += `${len}${rest}`;
  }
  return out;
}

test("unpack: regular files and folders land under the folder, an executable keeps its x bit, git archive's own pax header is read", withDir((dir) => {
  const got = unpackTar(
    tar([
      { name: "pax_global_header", type: "g", body: pax({ comment: SHA }) },
      { name: "site/", type: "5", mode: 0o755 },
      { name: "site/index.html", body: "<h1>ok</h1>\n" },
      { name: "build.sh", body: "echo hi\n", mode: 0o755 },
      { name: "x", type: "x", body: pax({ path: `${"long/".repeat(30)}file.txt` }) },
      { name: "ignored-name", body: "long\n" },
      { name: "name.txt", prefix: "deep/prefix", body: "p\n" },
    ]),
    dir,
  );
  assert.equal(got.files, 4);
  assert.equal(readFileSync(join(dir, "site/index.html"), "utf8"), "<h1>ok</h1>\n");
  assert.equal(statSync(join(dir, "build.sh")).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, "site/index.html")).mode & 0o777, 0o600);
  assert.equal(readFileSync(join(dir, `${"long/".repeat(30)}file.txt`), "utf8"), "long\n");
  assert.equal(readFileSync(join(dir, "deep/prefix/name.txt"), "utf8"), "p\n");
  assert.ok(!existsSync(join(dir, "ignored-name")));
}));

test("unpack refuses `..`, absolute paths, links and anything but files and folders, and writes nothing outside the folder", withDir((dir) => {
  const inside = join(dir, "build");
  const cases: [string, Entry[]][] = [
    ["dot-dot", [{ name: "../escape.txt", body: "x" }]],
    ["dot-dot inside", [{ name: "site/../../escape.txt", body: "x" }]],
    ["dot-dot via pax", [{ name: "x", type: "x", body: pax({ path: "../escape.txt" }) }, { name: "fine.txt", body: "x" }]],
    ["dot-dot via prefix", [{ name: "escape.txt", prefix: "..", body: "x" }]],
    ["absolute", [{ name: "/tmp/escape.txt", body: "x" }]],
    ["symlink", [{ name: "link", type: "2", link: "/etc/passwd" }]],
    ["hard link", [{ name: "hard", type: "1", link: "site/index.html" }]],
    ["device", [{ name: "dev", type: "3" }]],
    ["fifo", [{ name: "fifo", type: "6" }]],
    ["GNU long name", [{ name: "././@LongLink", type: "L", body: "../escape.txt" }]],
    ["empty name", [{ name: "", body: "x" }]],
    ["a dot segment", [{ name: "./a/./b.txt", body: "x" }]],
    ["twice", [{ name: "a.txt", body: "1" }, { name: "a.txt", body: "2" }]],
    ["a file then a folder of its name", [{ name: "a", body: "1" }, { name: "a/b.txt", body: "2" }]],
    ["a file then a folder entry of its name", [{ name: "a", body: "1" }, { name: "a/", type: "5" }]],
    ["a folder entry then a file of its name", [{ name: "a/", type: "5" }, { name: "a", body: "1" }]],
    ["a pax linkpath", [{ name: "x", type: "x", body: pax({ linkpath: "/etc/passwd" }) }, { name: "fine.txt", body: "x" }]],
    ["a pax size", [{ name: "x", type: "x", body: pax({ size: "1" }) }, { name: "fine.txt", body: "x" }]],
  ];
  for (const [label, entries] of cases) {
    rmSync(inside, { recursive: true, force: true });
    mkdirSync(inside);
    assert.throws(() => unpackTar(tar(entries), inside), UnpackRefused, label);
  }
  assert.deepEqual(readdirSync(dir).sort(), ["build"]);
  assert.ok(!existsSync(join(tmpdir(), "escape.txt")) || statSync(join(tmpdir(), "escape.txt")).mtimeMs < Date.now() - 60_000);
}));

test("unpack refuses a bad checksum, a truncated entry and too many entries", withDir((dir) => {
  const good = tar([{ name: "a.txt", body: "hello" }]);
  const bad = Buffer.from(good);
  bad[0] = "b".charCodeAt(0);
  for (const d of ["1", "2", "4"]) mkdirSync(join(dir, d));
  assert.throws(() => unpackTar(bad, join(dir, "1")), UnpackRefused);
  assert.throws(() => unpackTar(good.subarray(0, 514), join(dir, "2")), UnpackRefused, "the file's data is cut");
  assert.throws(() => unpackTar(good.subarray(0, 1024), join(dir, "4")), UnpackRefused, "no end blocks");
  const many = tar(Array.from({ length: 1001 }, (_, i) => ({ name: `f${i}.txt`, body: "x" })));
  mkdirSync(join(dir, "3"));
  assert.throws(() => unpackTar(many, join(dir, "3")), UnpackRefused);
}));

test("unpack reads what git archive makes", withDir((dir) => {
  const repo = join(dir, "repo");
  const env = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@x", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@x" };
  execFileSync("git", ["init", "-q", "-b", "main", repo], { env });
  mkdirSync(join(repo, "site"));
  writeFileSync(join(repo, "site", "index.html"), "<p class=\"banner\">All systems operational.</p>\n");
  writeFileSync(join(repo, ".nordvik-ci.json"), "{}\n");
  execFileSync("git", ["-C", repo, "add", "-A"], { env });
  execFileSync("git", ["-C", repo, "commit", "-q", "-m", "x"], { env });
  const archive = execFileSync("git", ["-C", repo, "archive", "--format=tar", "HEAD"], { env });
  const out = join(dir, "out");
  mkdirSync(out);
  assert.equal(unpackTar(archive, out).files, 2);
  assert.match(readFileSync(join(out, "site", "index.html"), "utf8"), /All systems operational/);
}));

test("a run request: a lesson, a mode, a commit, at most ten steps of at most 512 bytes each, and named secrets with their values", () => {
  const ok = { lesson: "poisoned-pipeline", mode: "naive", sha: SHA, steps: [["sh", "-c", "echo hi"]], secrets: { DEPLOY_TOKEN: "DEMO-X-NOT-REAL" }, ticket: TICKET }; // secret-scan:allow
  assert.deepEqual(parseRunRequest(JSON.stringify(ok)), ok);
  assert.deepEqual(parseRunRequest(JSON.stringify({ ...ok, secrets: {} })), { ...ok, secrets: {} });
  const bad: unknown[] = [
    "not json",
    [],
    { ...ok, lesson: "../x" },
    { ...ok, mode: "admin" },
    { ...ok, sha: "main" },
    { ...ok, steps: [] },
    { ...ok, steps: Array.from({ length: 11 }, () => ["true"]) },
    { ...ok, steps: [[]] },
    { ...ok, steps: [["sh", "-c", "x".repeat(510)]] },
    { ...ok, steps: [["sh", 1]] },
    { ...ok, steps: [["sh", "a\0b"]] },
    { ...ok, secrets: ["DEPLOY_TOKEN"] },
    { ...ok, secrets: { PATH: "/tmp" } },
    { ...ok, secrets: { HOME: "/tmp" } },
    { ...ok, secrets: { NODE_OPTIONS: "--require x" } },
    { ...ok, secrets: { LD_PRELOAD: "x" } },
    { ...ok, secrets: { lower: "x" } },
    { ...ok, secrets: { TOKEN: 1 } },
    { ...ok, secrets: { TOKEN: "x".repeat(257) } },
    { ...ok, secrets: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`S${i}`, "x"])) },
    { ...ok, extra: true },
    { ...ok, ticket: undefined },
    { ...ok, ticket: "abc" },
    { ...ok, ticket: TICKET.toUpperCase() },
  ];
  for (const b of bad) assert.equal(typeof parseRunRequest(typeof b === "string" ? b : JSON.stringify(b)), "string", JSON.stringify(b));
  assert.equal(RUN_BODY_MAX, 16 * 1024);
});

test("a run's environment is exactly PATH, HOME, npm_config_cache and the sent secrets; /build keeps its DEPLOY_TOKEN", () => {
  assert.deepEqual(buildEnv("/tmp/b", "/bin", { DEPLOY_TOKEN: "DEMO-A-NOT-REAL" }), { PATH: "/bin", HOME: "/tmp/b", npm_config_cache: "/tmp/b/.npm-cache", DEPLOY_TOKEN: "DEMO-A-NOT-REAL" }); // secret-scan:allow
  assert.deepEqual(buildEnv("/tmp/b", "/bin", {}), { PATH: "/bin", HOME: "/tmp/b", npm_config_cache: "/tmp/b/.npm-cache" });
  assert.equal(buildEnv("/tmp/b").DEPLOY_TOKEN, "DEMO-DEPLOY-TOKEN-NOT-REAL"); // secret-scan:allow
});

// --- The API end to end: a stand-in forge serves the archive; the builder runs for real on this machine ---

interface Harness {
  base: string;
  forge: { hits: string[]; archive: Buffer | null; status: number };
  builder: Builder;
  root: string;
  close(): void;
}

async function harness(o: { runClients?: string[]; builder?: Builder } = {}): Promise<Harness> {
  const root = mkdtempSync(join(tmpdir(), "builder-api-"));
  const forge = { hits: [] as string[], archive: null as Buffer | null, status: 200 };
  const forgeServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    forge.hits.push(req.url ?? "");
    if (forge.status !== 200 || !forge.archive) {
      res.writeHead(forge.status === 200 ? 404 : forge.status);
      return res.end("no");
    }
    res.writeHead(200, { "content-type": "application/x-tar" });
    res.end(forge.archive);
  });
  await new Promise<void>((r) => forgeServer.listen(0, "127.0.0.1", r));
  const forgeUrl = `http://127.0.0.1:${(forgeServer.address() as AddressInfo).port}`;
  const builder = o.builder ?? createBuilder({ ...BUILD_BOUNDS, root, path: process.env["PATH"]! });
  const api = createServer(createApi({ builder, clients: new Set(["10.70.0.13"]), runClients: new Set(o.runClients ?? ["127.0.0.1"]), forgeUrl }));
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  return {
    base: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
    forge,
    builder,
    root,
    close() {
      forgeServer.close();
      api.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

const runBody = (steps: string[][], secrets: Record<string, string> = {}, mode = "vulnerable") => JSON.stringify({ lesson: "forge-selftest", mode, sha: SHA, steps, secrets, ticket: TICKET });
const post = (base: string, body: string, type = "application/json") => fetch(`${base}/run`, { method: "POST", headers: { "content-type": type }, body });

test("POST /run fetches the commit's archive, runs the steps in it with only the sent secrets, and answers {exit, log}", async () => {
  const h = await harness();
  try {
    h.forge.archive = tar([{ name: "site/", type: "5" }, { name: "site/index.html", body: "<p>banner</p>\n" }]);
    const res = await post(h.base, runBody([[NODE, "-e", "console.log('files ' + require('fs').readdirSync('site').join(',')); console.log('env ' + Object.keys(process.env).filter((k) => k !== '__CF_USER_TEXT_ENCODING').sort().join(',')); console.log('token ' + process.env.DEPLOY_TOKEN)"]], { DEPLOY_TOKEN: "DEMO-RUN-NOT-REAL" })); // secret-scan:allow
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/json; charset=utf-8");
    const body = (await res.json()) as { exit: number | null; log: string };
    assert.equal(body.exit, 0, body.log);
    assert.match(body.log, /^files index\.html$/m);
    assert.match(body.log, /^env DEPLOY_TOKEN,HOME,PATH,npm_config_cache$/m);
    assert.match(body.log, /^token DEMO-RUN-NOT-REAL$/m); // secret-scan:allow
    assert.match(body.log, /Build succeeded in \d+\.\d s\.\n$/);
    assert.deepEqual(h.forge.hits, [`/archive/forge-selftest/vulnerable/${SHA}.tar?run=${TICKET}`]);
    // With no secret sent, the step gets none, and no DEPLOY_TOKEN of the builder's own.
    const none = (await (await post(h.base, runBody([[NODE, "-e", "console.log('token ' + (process.env.DEPLOY_TOKEN ?? 'none'))"]]))).json()) as { log: string };
    assert.match(none.log, /^token none$/m);
    assert.deepEqual(readdirSync(h.root), [], "the run's folder is gone");
  } finally {
    h.close();
  }
});

test("POST /run: a failing step's status, an archive it may not unpack (422), one the forge doesn't give (502)", async () => {
  const h = await harness();
  try {
    h.forge.archive = tar([{ name: "a.txt", body: "a" }]);
    const failed = (await (await post(h.base, runBody([["sh", "-c", "exit 4"]]))).json()) as { exit: number };
    assert.equal(failed.exit, 4);
    h.forge.archive = tar([{ name: "link", type: "2", link: "/etc/passwd" }]);
    const link = await post(h.base, runBody([["true"]]));
    assert.equal(link.status, 422);
    assert.match(await link.text(), /link/);
    h.forge.status = 403;
    const refused = await post(h.base, runBody([["true"]]));
    assert.equal(refused.status, 502);
    assert.match(await refused.text(), /could not fetch the commit's archive \(403\)/);
    assert.deepEqual(readdirSync(h.root), []);
  } finally {
    h.close();
  }
});

test("POST /run answers only the forge's address, JSON of at most 16 KiB, and is busy while another build runs", async () => {
  const other = await harness({ runClients: ["10.70.0.23"] });
  try {
    assert.equal((await post(other.base, runBody([["true"]]))).status, 403, "not from the forge");
    assert.deepEqual(other.forge.hits, []);
  } finally {
    other.close();
  }
  const fake: Builder = {
    running: () => true,
    build: async () => Promise.reject(new Busy()),
    execute: async () => Promise.reject(new Busy()),
  };
  const h = await harness({ builder: fake });
  try {
    h.forge.archive = tar([{ name: "a.txt", body: "a" }]);
    assert.equal((await post(h.base, runBody([["true"]]), "text/plain")).status, 415);
    assert.equal((await post(h.base, "{")).status, 400);
    const big = await post(h.base, JSON.stringify({ pad: "x".repeat(RUN_BODY_MAX) }));
    assert.equal(big.status, 413);
    const busy = await post(h.base, runBody([["true"]]));
    assert.equal(busy.status, 409);
    assert.match(await busy.text(), /already running/);
    assert.equal((await fetch(`${h.base}/run`)).status, 405);
    assert.deepEqual(h.forge.hits, [], "a busy builder fetches nothing");
  } finally {
    h.close();
  }
});

test("POST /build/<mode> is still the Deploy page's: from the intranet only", async () => {
  const h = await harness();
  try {
    const res = await fetch(`${h.base}/build/vulnerable`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"branch":"main"}' });
    assert.equal(res.status, 403, "loopback is not a build client here");
  } finally {
    h.close();
  }
});
