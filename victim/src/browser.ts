// The bot's one Chromium, launched at start and again whenever it goes away (a crash, a page that
// takes it down). Chromium's own sandbox is off (Playwright's default, --no-sandbox): it needs user
// namespaces or a setuid helper, which Docker's default seccomp profile and no-new-privileges refuse.
// The container is the boundary (see SECURITY.md). --disable-dev-shm-usage keeps its shared memory
// in /tmp (tmpfs) instead of the 64 MB /dev/shm, so the service needs no shm_size or ipc setting.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import type { Browser, LaunchOptions } from "playwright";

export const CHROMIUM_ARGS = ["--disable-dev-shm-usage"];

/** The hotel's Wi-Fi: the attacker's logging proxy (attacker/wifi.py), on `nordvik`. */
export const WIFI_PROXY = "http://10.68.0.20:3128";
const run = promisify(execFile);
const PEM_CERT = /^-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]+-----END CERTIFICATE-----\n?$/;
const MAX_CA_BYTES = 4096;

const CERTUTIL_MS = 5000;
const CLOSE_MS = 3000;
const CA_SUBJECT = "CN=Nordvik Demo Root CA (NOT REAL)";

/**
 * Kills every process whose environment has `HOME=<home>`: the Wi-Fi Chromium and its helpers, which a
 * `close()` that hung leaves running. Playwright's Browser has no process handle, and the run's HOME is
 * unique to it. Best effort: a process that is gone or unreadable is skipped (no /proc: nothing to do).
 */
export async function killByHome(home: string, opts: { procRoot?: string; kill?: (pid: number, signal: NodeJS.Signals) => void } = {}): Promise<void> {
  const procRoot = opts.procRoot ?? "/proc";
  const kill = opts.kill ?? ((pid: number, signal: NodeJS.Signals) => process.kill(pid, signal));
  const wanted = `HOME=${home}`;
  for (const entry of await readdir(procRoot).catch(() => [] as string[])) {
    const pid = Number(entry);
    if (!/^\d+$/.test(entry) || pid === process.pid) continue;
    try {
      if ((await readFile(join(procRoot, entry, "environ"), "latin1")).split("\0").includes(wanted)) kill(pid, "SIGKILL");
    } catch {
      // gone, or not ours to read
    }
  }
}

/**
 * A Chromium of its own for the hotel Wi-Fi run: all its traffic goes through the attacker's proxy
 * (`<-loopback>` lifts Chromium's built-in bypass for 127.0.0.0/8, so the victim's loopback forwarders
 * are not a way around it), and a fresh HOME (tmpfs) holds an NSS database that trusts the lab CA (as
 * the hotel's guests were told to install it). HSTS lives and dies with the browser. `dispose` closes it
 * (giving up on it after CLOSE_MS, then killing whatever still runs under that HOME) and removes the HOME. Every certutil call is bounded.
 */
export async function launchWifiBrowser(
  caPem: string,
  opts: {
    root?: string;
    proxy?: string;
    certutil?: string;
    certutilMs?: number;
    /** For tests: how Chromium is launched, how long `dispose` waits for it, and where /proc is and how a process is killed. */
    launch?: (options: LaunchOptions) => Promise<Browser>;
    closeMs?: number;
    procRoot?: string;
    kill?: (pid: number, signal: NodeJS.Signals) => void;
  } = {},
): Promise<{ browser: Browser; dispose(): Promise<void> }> {
  if (caPem.length > MAX_CA_BYTES || !PEM_CERT.test(caPem)) throw new Error("the CA is not one PEM certificate");
  const home = await mkdtemp(join(opts.root ?? "/home/node", "wifi-"));
  const removeHome = async () => {
    await rm(home, { recursive: true, force: true });
  };
  const certutil = (args: string[]) => run(opts.certutil ?? "certutil", args, { timeout: opts.certutilMs ?? CERTUTIL_MS, killSignal: "SIGKILL" });
  try {
    const db = `sql:${join(home, ".pki", "nssdb")}`;
    await mkdir(join(home, ".pki", "nssdb"), { recursive: true });
    await writeFile(join(home, "ca.pem"), caPem);
    await certutil(["-d", db, "-N", "--empty-password"]);
    await certutil(["-d", db, "-A", "-n", "nordvik-demo-ca", "-t", "C,,", "-i", join(home, "ca.pem")]);
    // Only the lab CA, by its name, is trusted: not whatever the portal happened to serve.
    const listed = await certutil(["-d", db, "-L", "-n", "nordvik-demo-ca"]);
    if (!listed.stdout.includes(CA_SUBJECT)) throw new Error(`the CA is not "${CA_SUBJECT}"`);
    const browser = await (opts.launch ?? ((o: LaunchOptions) => chromium.launch(o)))({
      args: CHROMIUM_ARGS,
      proxy: { server: opts.proxy ?? WIFI_PROXY, bypass: "<-loopback>" },
      env: { ...process.env, HOME: home } as Record<string, string>,
    });
    return {
      browser,
      async dispose() {
        try {
          let timer: NodeJS.Timeout | undefined;
          let hung = false;
          const gaveUp = new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              hung = true;
              resolve();
            }, opts.closeMs ?? CLOSE_MS);
          });
          await Promise.race([browser.close().catch(() => {}), gaveUp]);
          clearTimeout(timer);
          // A close that hung leaves Chromium running: kill it, so processes do not build up run after run.
          if (hung) await killByHome(home, { ...(opts.procRoot === undefined ? {} : { procRoot: opts.procRoot }), ...(opts.kill === undefined ? {} : { kill: opts.kill }) });
        } finally {
          await removeHome();
        }
      },
    };
  } catch (err) {
    await removeHome();
    throw err;
  }
}

export interface BrowserKeeper {
  /** The running browser, launching a new one if the last one disconnected or failed to start. */
  get(): Promise<Browser>;
  close(): Promise<void>;
}

export function keepBrowser(launch: () => Promise<Browser> = () => chromium.launch({ args: CHROMIUM_ARGS })): BrowserKeeper {
  let current: Promise<Browser> | null = null;
  const start = (): Promise<Browser> => {
    const p = launch();
    current = p;
    p.then(
      (b) => b.on("disconnected", () => {
        if (current === p) current = null;
      }),
      () => {
        if (current === p) current = null;
      },
    );
    return p;
  };
  return {
    get: () => current ?? start(),
    async close() {
      const p = current;
      current = null;
      if (p) await (await p).close().catch(() => {});
    },
  };
}
