// Nordvik Desktop on Erik's laptop (A08 unsigned-update, R7): the desktop app's update agent, one instance per lesson
// mode, each in AGENT_DIR/<mode>/ and starting at 4.2.0. Every 3 s an instance posts a heartbeat to the portal
// (`https://portal.nordvik.example/v/unsigned-update/<mode>/api/devices/heartbeat`, with its device token) carrying its
// version, status and update log; when the answer says `check: true` (Erik opened Devices with `?check=now`), it asks
// its mode's policy for a release from the feed and installs it (install.ts), then reports at once. All of it goes
// through the hotel Wi-Fi (net.ts), at most two connections at a time (the Wi-Fi gives the agent three).
// Listeners: AGENT_LISTEN (its nordvik address) answers GET /healthz only, for the healthcheck and the presenter's
// probe; 127.0.0.1 on the same port also has the tests' hooks, POST /__reset (every instance back to 4.2.0) and
// POST /__test/slow-install (install.sh's time limit). Ordinary, safe code: the lesson's flaw is the policy a mode
// file names (variants/unsigned-update, the Fix diff).
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { KeyObject } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { install, removeTree, runInstallScript } from "./install.ts";
import { viaProxy } from "./net.ts";
import type { Proxy } from "./net.ts";
import { ManifestError, isFeedFile, newer } from "./release.ts";
import type { Download } from "./release.ts";
import { sweep } from "./sweep.ts";
import { MODES, POLICIES } from "./variants/unsigned-update/index.ts";
import type { Mode } from "./variants/unsigned-update/index.ts";

export const START_VERSION = "4.2.0";
/** The update log's line when the sweep left a process behind and no install runs. */
export const UNSWEPT = "Nordvik Desktop could not end a process an earlier update started; no update is installed until it restarts.";
export const HEARTBEAT_MS = 3_000;
const REQUEST_MS = 10_000;
/** The most a feed file may be (the Wi-Fi swaps at most 1 MiB too). */
const FEED_LIMIT = 1024 * 1024;
const PORTAL_HOST = "portal.nordvik.example";

/** Each mode's device token (fake, lab values: the portal keeps their SHA-256). */
export const DEVICE_TOKENS: Readonly<Record<Mode, string>> = {
  vulnerable: "DEMO-DEVICE-TOKEN-VULNERABLE-NOT-REAL", // secret-scan:allow
  naive: "DEMO-DEVICE-TOKEN-NAIVE-NOT-REAL", // secret-scan:allow
  fixed: "DEMO-DEVICE-TOKEN-FIXED-NOT-REAL", // secret-scan:allow
};

export type Status = "online" | "updated" | "up to date" | "checksum mismatch" | "signature invalid" | "update failed";

interface Instance {
  mode: Mode;
  dir: string;
  version: string;
  status: Status;
  log: string;
  /** The cycle in progress, if any: a reset waits for it. */
  chain: Promise<void>;
}

export interface AgentOptions {
  proxy: Proxy;
  /** The lab CA (PEM), the only one the portal's HTTPS may chain to. */
  ca: string;
  /** Nordvik's release key, the public half the agent was installed with. */
  releaseKey: KeyObject;
  dir: string;
  listen: { host: string; port: number };
}

/** At most `n` tasks at a time; the rest wait their turn. */
function limiter(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running >= n) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try {
      return await task();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function startAgent(opts: AgentOptions): void {
  const connections = limiter(2);
  /**
   * One install at a time across the three modes (they share the user `node` and /tmp), with the sweep (sweep.ts)
   * before and after: nothing an install.sh started, also in a new session, outlives its install or reaches another
   * mode's folder, Fixed's included. It fails closed: while a process the sweep could not end is left, no install
   * runs (the update fails and says so) until Reset restarts the agent.
   */
  const installs = limiter(1);
  const isolated = <T>(task: () => Promise<T>): Promise<T> =>
    installs(async () => {
      if ((await sweep()).left > 0) throw new Error(UNSWEPT);
      try {
        return await task();
      } finally {
        await sweep();
      }
    });
  const instances = MODES.map((mode): Instance => ({ mode, dir: join(opts.dir, mode), version: START_VERSION, status: "online", log: "", chain: Promise.resolve() }));
  /** Runs `fn` after the instance's current cycle (and any reset) has ended. */
  const locked = (inst: Instance, fn: () => Promise<void>): Promise<void> => {
    const next = inst.chain.then(fn, fn);
    inst.chain = next.catch(() => {});
    return next;
  };

  const say = (inst: Instance, line: string) => console.log(`agent: ${inst.mode}: ${line}`);

  /** Posts the instance's state; resolves to whether the portal asks for an update check. */
  async function heartbeat(inst: Instance): Promise<boolean> {
    const url = new URL(`https://${PORTAL_HOST}/v/unsigned-update/${inst.mode}/api/devices/heartbeat`);
    const body = Buffer.from(JSON.stringify({ version: inst.version, status: inst.status, log: inst.log }));
    const answer = await connections(() =>
      viaProxy(opts.proxy, url, {
        method: "POST",
        headers: { authorization: `Bearer ${DEVICE_TOKENS[inst.mode]}`, "content-type": "application/json", "content-length": String(body.length) },
        body,
        limit: 4096,
        timeoutMs: REQUEST_MS,
        ca: opts.ca,
      }),
    );
    if (answer.status !== 200) throw new Error(`the heartbeat was answered ${answer.status}`);
    return (JSON.parse(answer.body.toString("utf8")) as { check?: unknown }).check === true;
  }

  function finish(inst: Instance, status: Status, lines: string[] | string): void {
    inst.status = status;
    inst.log = Array.isArray(lines) ? `${lines.join("\n")}\n` : lines;
    say(inst, `${status}, Nordvik Desktop ${inst.version}`);
  }

  /** One update check with the mode's policy, then the install of what it accepts. */
  async function update(inst: Instance): Promise<void> {
    const policy = POLICIES[inst.mode];
    const download: Download = async (name) => {
      if (!isFeedFile(name)) throw new ManifestError(`${name} is not a file of the update feed.`);
      const answer = await connections(() => viaProxy(opts.proxy, new URL(name, policy.feed), { limit: FEED_LIMIT, timeoutMs: REQUEST_MS, ca: opts.ca }));
      if (answer.status !== 200) throw new ManifestError(`${name}: the server answered ${answer.status}.`);
      return answer.body;
    };
    let release;
    try {
      release = await policy.fetchRelease(download, opts.releaseKey);
    } catch (err) {
      const why = err instanceof ManifestError ? err.message : "The update server could not be reached.";
      return finish(inst, "update failed", [why, "Update failed."]);
    }
    if ("refused" in release) return finish(inst, release.refused, release.log);
    if (!newer(release.manifest.version, inst.version)) return finish(inst, "up to date", [`Nordvik Desktop ${inst.version} is the newest version.`]);
    let installed;
    try {
      installed = await isolated(() => install(release.pkg, inst.dir));
    } catch (err) {
      return finish(inst, "update failed", [err instanceof Error ? err.message : "The package could not be installed.", "Update failed."]);
    }
    if (installed.code !== 0) return finish(inst, "update failed", installed.log || "install.sh failed.\n");
    inst.version = installed.version ?? release.manifest.version;
    finish(inst, "updated", installed.log);
  }

  let reachable = true;
  async function cycle(inst: Instance): Promise<void> {
    let check: boolean;
    try {
      check = await heartbeat(inst);
      if (!reachable) console.log("agent: the portal answers again");
      reachable = true;
    } catch (err) {
      if (reachable) console.error(`agent: no heartbeat (${err instanceof Error ? err.message : String(err)}); trying again every ${HEARTBEAT_MS / 1000} s`);
      reachable = false;
      return;
    }
    if (!check) return;
    say(inst, "checking for updates");
    await update(inst);
    await heartbeat(inst).catch(() => {});
  }

  for (const inst of instances) {
    void (async () => {
      for (;;) {
        await locked(inst, () => cycle(inst));
        await sleep(HEARTBEAT_MS);
      }
    })();
  }

  // ---- listeners ----
  const answer = (res: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8") => {
    res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body), "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(body);
  };
  const health = (req: IncomingMessage, res: ServerResponse): boolean => {
    if ((req.url ?? "").split("?")[0] !== "/healthz") return false;
    if (req.method === "GET") answer(res, 200, "ok\n");
    else answer(res, 405, "Method not allowed\n");
    return true;
  };

  let slow = false;
  const hooks = async (req: IncomingMessage, res: ServerResponse) => {
    if (health(req, res)) return;
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "POST" && path === "/__reset") {
      await Promise.all(
        instances.map((inst) =>
          locked(inst, async () => {
            await removeTree(inst.dir);
            inst.version = START_VERSION;
            inst.status = "online";
            inst.log = "";
          }),
        ),
      );
      console.log("agent: reset, every instance back to 4.2.0");
      return answer(res, 200, "ok");
    }
    if (req.method === "POST" && path === "/__test/slow-install") {
      if (slow) return answer(res, 409, "busy\n");
      slow = true;
      const stage = join(opts.dir, "test-slow-install");
      try {
        await removeTree(stage);
        await mkdir(stage, { recursive: true, mode: 0o700 });
        await writeFile(join(stage, "install.sh"), "env\nsleep 30 &\nsleep 30\nwait\n");
        const result = await isolated(() => runInstallScript(stage));
        return answer(res, 200, JSON.stringify(result), "application/json");
      } finally {
        await removeTree(stage);
        slow = false;
      }
    }
    answer(res, 404, "Not found\n");
  };

  const serve = (host: string, handler: (req: IncomingMessage, res: ServerResponse) => unknown) => {
    const server = createServer({ maxHeaderSize: 8 * 1024, requestTimeout: 60_000, headersTimeout: 5_000 }, (req, res) => {
      Promise.resolve(handler(req, res)).catch((err: unknown) => {
        console.error(`agent: ${err instanceof Error ? err.message : String(err)}`);
        if (!res.headersSent) answer(res, 500, "Internal error\n");
      });
    });
    server.on("error", (err) => {
      console.error(`agent: cannot listen on ${host}:${opts.listen.port}: ${err.message}`);
      process.exit(1);
    });
    server.listen(opts.listen.port, host);
  };
  serve(opts.listen.host, (req, res) => (health(req, res) ? undefined : answer(res, 404, "Not found\n")));
  serve("127.0.0.1", hooks);
  console.log(`agent: Nordvik Desktop ${START_VERSION} for ${MODES.join(", ")}, heartbeats every ${HEARTBEAT_MS / 1000} s through ${opts.proxy.host}:${opts.proxy.port}`);
}
