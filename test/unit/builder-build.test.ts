// A08 dependency-confusion: the build server's runs (R6's bounds), with harmless commands in place of npm. Each build
// gets a fresh folder holding exactly its files, runs its steps there with exactly PATH, HOME, npm_config_cache and
// DEPLOY_TOKEN, logs `$ <command>` and the output, stops at the first failure, is killed whole at its time limit, keeps
// at most its log cap, is alone (a second one at once is Busy) and always leaves no folder behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILD_BOUNDS, Busy, DEPLOY_TOKEN, Unswept, buildEnv, createBuilder } from "../../targets/builder/src/build.ts";

const FILES = { "package.json": '{"name":"invoice-export"}\n', ".npmrc": "registry=http://10.70.0.20:4873/\n" };
const NODE = process.execPath;

function withRoot(fn: (root: string) => Promise<void>): () => Promise<void> {
  return async () => {
    const root = mkdtempSync(join(tmpdir(), "builder-test-"));
    try {
      await fn(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("R6's bounds: 60 s, a 256 KiB log, and the fake CI secret a real build would hold", () => {
  assert.deepEqual(BUILD_BOUNDS, { limitMs: 60_000, logCap: 256 * 1024 });
  assert.equal(DEPLOY_TOKEN, "DEMO-DEPLOY-TOKEN-NOT-REAL"); // secret-scan:allow
  assert.deepEqual(Object.keys(buildEnv("/tmp/build-x")).sort(), ["DEPLOY_TOKEN", "HOME", "PATH", "npm_config_cache"]);
  assert.deepEqual(buildEnv("/tmp/build-x"), { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp/build-x", npm_config_cache: "/tmp/build-x/.npm-cache", DEPLOY_TOKEN: "DEMO-DEPLOY-TOKEN-NOT-REAL" }); // secret-scan:allow
});

test("a build runs its steps in a fresh folder of exactly its files, with exactly the build's environment, logs each command, and removes the folder", withRoot(async (root) => {
  const builder = createBuilder({ ...BUILD_BOUNDS, root, path: process.env["PATH"]! });
  const r = await builder.build("vulnerable", FILES, [
    [NODE, "-e", "console.log('files ' + require('fs').readdirSync('.').sort().join(','))"],
    [NODE, "-e", "console.log('env ' + Object.keys(process.env).filter((k) => k !== '__CF_USER_TEXT_ENCODING').sort().join(','))"],
    [NODE, "-e", "console.log('cwd ' + (process.cwd() === require('fs').realpathSync(process.env.HOME))); console.log('cache ' + (process.env.npm_config_cache === process.env.HOME + '/.npm-cache')); console.error('to stderr')"],
  ]);
  assert.equal(r.exit, 0);
  assert.equal(r.timedOut, false);
  const lines = r.log.split("\n");
  assert.equal(lines[0], `$ ${NODE} -e console.log('files ' + require('fs').readdirSync('.').sort().join(','))`);
  assert.ok(lines.includes("files .npmrc,package.json"), r.log);
  assert.ok(lines.includes("env DEPLOY_TOKEN,HOME,PATH,npm_config_cache"), r.log);
  assert.ok(lines.includes("cwd true") && lines.includes("cache true") && lines.includes("to stderr"), r.log);
  assert.match(lines.at(-2)!, /^Build succeeded in \d+\.\d s\.$/);
  assert.equal(lines.at(-1), "");
  assert.deepEqual(readdirSync(root), [], "the build's folder is gone");
}));

test("the folder is named after the label, and a lockfile is written when the build has one", withRoot(async (root) => {
  const builder = createBuilder({ ...BUILD_BOUNDS, root, path: process.env["PATH"]! });
  const r = await builder.build("fixed", { ...FILES, "package-lock.json": "{}\n" }, [[NODE, "-e", "console.log(require('path').basename(process.cwd()).replace(/[^-]+$/, 'X'), require('fs').readdirSync('.').sort().join(','))"]]);
  assert.match(r.log, /^build-fixed-X \.npmrc,package-lock\.json,package\.json$/m);
}));

test("a failing step ends the build: the steps after it never run, and the log says how it ended", withRoot(async (root) => {
  const builder = createBuilder({ ...BUILD_BOUNDS, root, path: process.env["PATH"]! });
  const r = await builder.build("naive", FILES, [[NODE, "-e", "console.log('first'); process.exit(3)"], [NODE, "-e", "console.log('second')"]]);
  assert.equal(r.exit, 3);
  assert.match(r.log, /^first$/m);
  assert.doesNotMatch(r.log, /second/);
  assert.match(r.log, /^Build failed after \d+\.\d s \(exit status 3\)\.$/m);
  assert.deepEqual(readdirSync(root), []);
}));

test("a build past its time limit is killed with its whole process group, and nothing it started is left", withRoot(async (root) => {
  const builder = createBuilder({ limitMs: 800, logCap: BUILD_BOUNDS.logCap, root, path: process.env["PATH"]! });
  const started = Date.now();
  const r = await builder.build("vulnerable", FILES, [["sh", "-c", "echo pid $$; sleep 30 & echo pid $!; wait"], [NODE, "-e", "console.log('never')"]]);
  const took = Date.now() - started;
  assert.ok(took < 3_000, `ended at the limit, not when the sleep would have: ${took} ms`);
  assert.equal(r.timedOut, true);
  assert.equal(r.exit, null);
  assert.doesNotMatch(r.log, /never/);
  assert.match(r.log, /^Build stopped after 0\.8 s: a build may run for at most 0\.8 s\.$/m);
  const pids = [...r.log.matchAll(/^pid (\d+)$/gm)].map((m) => Number(m[1]));
  assert.equal(pids.length, 2, r.log);
  await new Promise((resolve) => setTimeout(resolve, 200));
  for (const pid of pids) assert.ok(!alive(pid), `process ${pid} is gone`);
  assert.deepEqual(readdirSync(root), []);
}));

test("what a build leaves running in its group after a step ends is killed too", withRoot(async (root) => {
  const builder = createBuilder({ ...BUILD_BOUNDS, root, path: process.env["PATH"]! });
  const r = await builder.build("naive", FILES, [["sh", "-c", "sleep 30 > /dev/null 2>&1 & echo pid $!"]]);
  assert.equal(r.exit, 0);
  const pid = Number(/^pid (\d+)$/m.exec(r.log)![1]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(!alive(pid), `the background sleep ${pid} is gone`);
}));

test("the log keeps at most its cap, says so, and still ends with how the build ended", withRoot(async (root) => {
  const builder = createBuilder({ limitMs: 10_000, logCap: 4096, root, path: process.env["PATH"]! });
  const r = await builder.build("vulnerable", FILES, [[NODE, "-e", "for (let i = 0; i < 2000; i++) console.log('line ' + i)"]]);
  assert.ok(Buffer.byteLength(r.log) < 4096 + 200, `${Buffer.byteLength(r.log)} bytes`);
  assert.match(r.log, /^\[The log is longer than 4 KiB; the rest is not kept\.\]$/m);
  assert.match(r.log, /Build succeeded in \d+\.\d s\.\n$/);
}));

test("one build at a time: a second build while one runs is Busy, and the builder is free again afterwards", withRoot(async (root) => {
  const builder = createBuilder({ ...BUILD_BOUNDS, root, path: process.env["PATH"]! });
  const first = builder.build("vulnerable", FILES, [[NODE, "-e", "setTimeout(() => {}, 300)"]]);
  assert.equal(builder.running(), true);
  await assert.rejects(builder.build("fixed", FILES, [[NODE, "-e", ""]]), (err: unknown) => err instanceof Busy && err.message === "A build is already running.");
  assert.equal((await first).exit, 0);
  assert.equal(builder.running(), false);
  assert.equal((await builder.build("fixed", FILES, [[NODE, "-e", ""]])).exit, 0);
}));

test("the sweep fails closed: while it reports a process left, every build is refused as Unswept and runs nothing; once none is left, builds run again", withRoot(async (root) => {
  let left = 1;
  const sweeps: number[] = [];
  const builder = createBuilder({ ...BUILD_BOUNDS, root, path: process.env["PATH"]!, sweep: async () => (sweeps.push(left), { signalled: 0, left }) });
  const marker = join(root, "ran");
  const step = [NODE, "-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "")`];
  for (let i = 0; i < 2; i++) {
    await assert.rejects(builder.build("fixed", FILES, [step]), (err: unknown) => err instanceof Unswept && /could not end a process an earlier build started/.test(err.message));
    assert.equal(existsSync(marker), false, "no step ran");
    assert.equal(builder.running(), false);
  }
  assert.deepEqual(readdirSync(root), [], "no folder was made");
  left = 0;
  assert.equal((await builder.build("fixed", FILES, [step])).exit, 0);
  assert.equal(existsSync(marker), true);
  assert.ok(sweeps.length >= 5, "a sweep before and after each build");
}));

test("a command that cannot start fails the build, and the folder still goes", withRoot(async (root) => {
  const builder = createBuilder({ ...BUILD_BOUNDS, root, path: process.env["PATH"]! });
  const r = await builder.build("vulnerable", FILES, [["/no/such/npm", "install"]]);
  assert.notEqual(r.exit, 0);
  assert.match(r.log, /^\/no\/such\/npm could not start\.$/m);
  assert.ok(!existsSync(join(root, "x")));
  assert.deepEqual(readdirSync(root), []);
}));
