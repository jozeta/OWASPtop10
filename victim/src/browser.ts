// The bot's one Chromium, launched at start and again whenever it goes away (a crash, a page that
// takes it down). Chromium's own sandbox is off (Playwright's default, --no-sandbox): it needs user
// namespaces or a setuid helper, which Docker's default seccomp profile and no-new-privileges refuse.
// The container is the boundary (see SECURITY.md). --disable-dev-shm-usage keeps its shared memory
// in /tmp (tmpfs) instead of the 64 MB /dev/shm, so the service needs no shm_size or ipc setting.
import { chromium } from "playwright";
import type { Browser } from "playwright";

export const CHROMIUM_ARGS = ["--disable-dev-shm-usage"];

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
