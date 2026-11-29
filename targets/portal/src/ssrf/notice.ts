// The portal's service notice: a line Nordvik's staff can leave in the internal cache (Redis,
// REDIS_URL), shown as a banner on the A10 lessons' sign-in and feature pages. One key per lesson
// mode (R11): `notice:<variant>/<mode>`. The portal only ever reads it, within 200 ms, and shows
// nothing when the cache is away: a slow or dead cache must never slow or break a page.
import { createClient } from "redis";
import type { Mode } from "../../../../packages/trace/src/types.ts";

const READ_TIMEOUT_MS = 200;
/** A banner is a line, not a page. */
const MAX_NOTICE = 400;

const open = (url: string) =>
  // No offline queue: while the cache is away a read fails at once instead of waiting for it.
  createClient({ url, disableOfflineQueue: true, socket: { connectTimeout: 1000, reconnectStrategy: (n) => Math.min(n * 200, 2000) } });
let cache: { client: ReturnType<typeof open>; connected: Promise<unknown>; settled: boolean } | undefined;

function connection(): typeof cache {
  const url = process.env["REDIS_URL"];
  if (!url) return undefined;
  if (!cache) {
    const client = open(url);
    client.on("error", () => {
      // Every read already falls back to "no notice".
    });
    const entry = { client, connected: Promise.resolve<unknown>(undefined), settled: false };
    entry.connected = client.connect().catch(() => {}).then(() => {
      entry.settled = true;
    });
    cache = entry;
  }
  return cache;
}

/** The notice for this lesson mode, or undefined (none set, the cache is away, or it was too slow). */
export async function readNotice(variant: string, mode: Mode): Promise<string | undefined> {
  const c = connection();
  if (!c) return undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    // A read that arrives while the first connection is still being made waits for it (within this call's
    // own 200 ms: the wait is released then, so a cache that never answers leaves nothing pending); once the
    // connection has settled, a read with the cache down answers at once.
    const read = (async () => {
      if (!c.settled) {
        let wait: NodeJS.Timeout | undefined;
        await Promise.race([c.connected, new Promise((resolve) => (wait = setTimeout(resolve, READ_TIMEOUT_MS)))]);
        clearTimeout(wait);
      }
      return c.client.isReady ? await c.client.get(`notice:${variant}/${mode}`) : null;
    })();
    read.catch(() => {});
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), READ_TIMEOUT_MS);
    });
    const value = await Promise.race([read, late]);
    return typeof value === "string" && value !== "" ? value.slice(0, MAX_NOTICE) : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Closes the cache connection (the tests', so a process can end). */
export async function closeNotice(): Promise<void> {
  const c = cache;
  cache = undefined;
  if (c?.client.isOpen) await c.client.quit().catch(() => c.client.destroy());
}
