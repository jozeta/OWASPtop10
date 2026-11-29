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
let cache: { client: ReturnType<typeof open>; connected: Promise<unknown>; waited: boolean } | undefined;

function connection(): typeof cache {
  const url = process.env["REDIS_URL"];
  if (!url) return undefined;
  if (!cache) {
    const client = open(url);
    client.on("error", () => {
      // Every read already falls back to "no notice".
    });
    cache = { client, connected: client.connect().catch(() => {}), waited: false };
  }
  return cache;
}

/** The notice for this lesson mode, or undefined (none set, the cache is away, or it was too slow). */
export async function readNotice(variant: string, mode: Mode): Promise<string | undefined> {
  const c = connection();
  if (!c) return undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    // Only the first read waits for the first connection (a fresh process); with the cache down, later
    // reads answer at once and no waiter piles up behind a connect that never finishes.
    const first = !c.waited;
    c.waited = true;
    const read = (async () => {
      if (first) await c.connected;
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
