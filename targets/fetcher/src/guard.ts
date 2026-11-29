// The mechanics every Fixed mode uses (R6): which addresses are never fetched, a resolver that checks
// every answer and pins one, and an HTTP client that connects to that pin only and never follows a
// redirect. The decisions (the allowlist, the schemes, the hop loop, the caps) live in each fixed.ts.
import { BlockList, isIP, isIPv4, isIPv6 } from "node:net";
import type { LookupAddress } from "node:dns";
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import type { ClientRequest, IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { AbandonedError, slots } from "./curl.ts";

// R7, IPv4. Each range with the reason a refusal names. 198.51.100.0/24 (TEST-NET-2) is the lab's
// stand-in internet and stays open; the other two documentation ranges hold nothing here and are
// blocked. A production list follows the IANA special-purpose registry instead (.claude-standards).
const V4: [net: string, prefix: number, reason: string][] = [
  ["0.0.0.0", 8, "unspecified"],
  ["10.0.0.0", 8, "private"],
  ["100.64.0.0", 10, "shared (CGNAT)"],
  ["127.0.0.0", 8, "loopback"],
  ["169.254.0.0", 16, "link-local"],
  ["172.16.0.0", 12, "private"],
  ["192.0.0.0", 24, "reserved"],
  ["192.0.2.0", 24, "documentation"],
  ["192.168.0.0", 16, "private"],
  ["198.18.0.0", 15, "reserved"],
  ["203.0.113.0", 24, "documentation"],
  ["224.0.0.0", 4, "multicast"],
  ["240.0.0.0", 4, "reserved"],
];
// R7, IPv6, most specific first (::/128 and ::1/128 sit inside ::/96). ::ffff:0:0/96 is not here:
// an IPv4-mapped address is unwrapped and its IPv4 address checked against V4 (below).
const V6: [net: string, prefix: number, reason: string][] = [
  ["::", 128, "unspecified"],
  ["::1", 128, "loopback"],
  ["::", 96, "reserved"], // IPv4-compatible (::a.b.c.d)
  ["::ffff:0:0:0", 96, "reserved"], // IPv4-translated (SIIT)
  ["64:ff9b::", 96, "reserved"], // NAT64
  ["64:ff9b:1::", 48, "reserved"], // local NAT64
  ["100::", 64, "reserved"], // discard
  ["2001:db8::", 32, "documentation"],
  ["2001::", 32, "reserved"], // Teredo
  ["2002::", 16, "reserved"], // 6to4: embeds any IPv4 address
  ["fc00::", 7, "private"], // unique local
  ["fe80::", 10, "link-local"],
  ["fec0::", 10, "site-local"],
  ["ff00::", 8, "multicast"],
];
const lists = (table: typeof V4, type: "ipv4" | "ipv6") =>
  table.map(([net, prefix, reason]) => {
    const list = new BlockList();
    list.addSubnet(net, prefix, type);
    return { list, reason };
  });
const V4_LISTS = lists(V4, "ipv4");
const V6_LISTS = lists(V6, "ipv6");

/** The 16 bytes of a valid IPv6 address (net.isIPv6 checked first; no zone id). */
function ipv6Bytes(ip: string): number[] {
  let text = ip.toLowerCase();
  const tail: number[] = [];
  const dotted = /:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    tail.push(...dotted[1]!.split(".").map(Number));
    text = text.slice(0, dotted.index + 1) + "0:0";
  }
  const [head, rest] = text.split("::") as [string, string | undefined];
  const groups = (s: string) => (s ? s.split(":").map((g) => parseInt(g, 16)) : []);
  const left = groups(head);
  const right = rest === undefined ? [] : groups(rest);
  const words = rest === undefined ? left : [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
  const bytes = words.flatMap((w) => [w >> 8, w & 0xff]);
  if (tail.length) bytes.splice(12, 4, ...tail);
  return bytes;
}

/**
 * Why `ip` must never be fetched, or null when it may be. Only a plain address counts: a name, a
 * shorthand IPv4 form (`127.1`, `2130706433`: WHATWG `URL` normalises those before this is asked), a
 * zone id or anything else is "not an address". Brackets from `URL.hostname` are accepted.
 */
export function blockedReason(ip: string): string | null {
  const addr = /^\[.*\]$/.test(ip) ? ip.slice(1, -1) : ip;
  if (isIPv4(addr)) {
    for (const { list, reason } of V4_LISTS) if (list.check(addr, "ipv4")) return reason;
    return null;
  }
  if (!isIPv6(addr) || addr.includes("%")) return "not an address";
  const b = ipv6Bytes(addr);
  // IPv4-mapped (::ffff:a.b.c.d): the kernel connects to the IPv4 address, so that is what is checked.
  if (b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) return blockedReason(b.slice(12).join("."));
  for (const { list, reason } of V6_LISTS) if (list.check(addr, "ipv6")) return reason;
  return null;
}

export interface Pin { readonly address: string; readonly family: 4 | 6 }
// Every pin resolveChecked issued. getPinned takes no other, so no caller can hand it an address that
// skipped the checks; pins are frozen, so none can be changed after the check either.
const issued = new WeakSet<Pin>();
function issue(address: string): Pin {
  const pin = Object.freeze({ address, family: isIP(address) as 4 | 6 });
  issued.add(pin);
  return pin;
}
/** A pin for any address, unchecked: for the unit tests' loopback servers only. It throws outside `node --test` (NODE_TEST_CONTEXT is set there), and a unit test keeps it out of the other files of targets/fetcher/src. */
export function unsafePinForTests(address: string): Pin {
  if (!process.env["NODE_TEST_CONTEXT"]) throw new Error("unsafePinForTests is for the unit tests only");
  if (!isIP(address)) throw new TypeError(`unsafePinForTests: ${address} is not an address`);
  return issue(address);
}
/** Every address a name resolves to (`dns.lookup` with `all: true`), in the resolver's order. */
export type LookupAll = (host: string) => Promise<{ address: string; family: number }[]>;
const systemLookup: LookupAll = (host) => dnsLookup(host, { all: true, order: "verbatim" });

/**
 * Resolves `host` once, refuses it when any answer is blocked (or none comes), and pins the first
 * answer. An address literal (brackets allowed) is checked as it is, without a lookup.
 */
export async function resolveChecked(host: string, lookup: LookupAll = systemLookup): Promise<Pin | { refused: string }> {
  const literal = /^\[.*\]$/.test(host) ? host.slice(1, -1) : host;
  if (isIP(literal)) {
    const reason = blockedReason(literal);
    return reason ? { refused: `${literal} is ${reason}` } : issue(literal);
  }
  let answers: { address: string; family: number }[];
  try {
    answers = await lookup(host);
  } catch {
    return { refused: `${host} does not resolve` };
  }
  if (!answers.length) return { refused: `${host} does not resolve` };
  for (const { address } of answers) {
    const reason = blockedReason(address);
    if (reason) return { refused: `${host} resolves to ${address}, which is ${reason}` };
  }
  return issue(answers[0]!.address);
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
/**
 * A `lookup` for `net`/`http` that answers the pin, whatever name it is asked for. It serves both
 * forms net uses: one address `(err, address, family)`, and `{ all: true }` (autoSelectFamily, the
 * default since Node 20) `(err, [{ address, family }])`.
 */
export function pinnedLookup(pin: Pin) {
  return (_host: string, options: { all?: boolean } | LookupCallback | number | undefined, callback?: LookupCallback): void => {
    const cb = (typeof options === "function" ? options : callback)!;
    const all = typeof options === "object" && options !== null && options.all === true;
    queueMicrotask(() => (all ? cb(null, [{ address: pin.address, family: pin.family }]) : cb(null, pin.address, pin.family)));
  };
}

export type PinnedResponse = { status: number; headers: Record<string, string>; location?: string; body: Buffer } | { error: "timeout" | "too-large" | "connect" };
export interface PinnedOptions {
  timeoutMs: number;
  maxBytes: number;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  /** Aborts the wait for a worker slot: a request that gave up while queued never connects (answer: timeout). */
  signal?: AbortSignal;
}

/**
 * One HTTP(S) request to `url`, connected to `pin` and nothing else; a redirect is returned (its
 * `location`), never followed. The whole exchange is bounded by `timeoutMs`; past `maxBytes` the
 * socket is destroyed. Userinfo in the URL is never sent. Shares the worker's four slots with curl.
 */
export async function getPinned(url: URL, pin: Pin, opts: PinnedOptions): Promise<PinnedResponse> {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new TypeError(`getPinned: the scheme ${url.protocol} is not http or https`);
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  // A literal address connects without any lookup, so it has to be the pin itself.
  if (!issued.has(pin)) throw new TypeError("getPinned: the pin was not issued by resolveChecked");
  if (isIP(host) && host !== pin.address) throw new TypeError(`getPinned: ${host} is not the pinned ${pin.address}`);
  try {
    return await slots.run(() => pinnedRequest(url, host, pin, opts), opts.signal);
  } catch (err) {
    if (err instanceof AbandonedError) return { error: "timeout" };
    throw err;
  }
}

function pinnedRequest(url: URL, host: string, pin: Pin, opts: PinnedOptions): Promise<PinnedResponse> {
  return new Promise((resolve) => {
    let settled = false;
    let res: IncomingMessage | undefined;
    let req: ClientRequest | undefined;
    let timer: NodeJS.Timeout | undefined;
    const finish = (r: PinnedResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req?.destroy();
      res?.destroy();
      resolve(r);
    };
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    const body = opts.body === undefined ? undefined : Buffer.from(opts.body);
    // request() throws synchronously on what Node refuses to send (a header value outside Latin-1, a
    // bad method): that is an answer, not a crash, and no timer is armed for a request never made.
    try {
      req = request(
        {
          protocol: url.protocol,
          hostname: host,
          port: url.port || (url.protocol === "https:" ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method: opts.method ?? "GET",
          headers: { ...opts.headers, host: url.host, ...(body ? { "content-length": String(body.length) } : {}) },
          agent: false,
          lookup: pinnedLookup(pin),
          ...(url.protocol === "https:" && !isIP(host) ? { servername: host } : {}),
        },
        (response) => {
          res = response;
          const declared = Number(response.headers["content-length"]);
          if (Number.isFinite(declared) && declared > opts.maxBytes) return finish({ error: "too-large" });
          const chunks: Buffer[] = [];
          let size = 0;
          response.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > opts.maxBytes) return finish({ error: "too-large" });
            chunks.push(chunk);
          });
          response.on("end", () => {
            const headers: Record<string, string> = {};
            for (const [k, v] of Object.entries(response.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(", ") : v;
            finish({ status: response.statusCode ?? 0, headers, ...(headers["location"] !== undefined ? { location: headers["location"] } : {}), body: Buffer.concat(chunks) });
          });
          response.on("error", () => finish({ error: "connect" }));
          response.on("aborted", () => finish({ error: "connect" }));
        },
      );
      req.on("error", () => finish({ error: "connect" }));
      timer = setTimeout(() => finish({ error: "timeout" }), opts.timeoutMs);
      req.end(body);
    } catch {
      finish({ error: "connect" });
    }
  });
}
