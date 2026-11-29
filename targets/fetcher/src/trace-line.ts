// The trace lines the worker returns for its outgoing requests: who sent the request (the fetch worker, not
// the portal), to which address and on which network, through which redirects, and how long it took. The
// presenter shows them as text. A line names only what the request did: never a response body, and never
// a token a Fixed mode protects.
import type { CurlResult } from "./curl.ts";
import type { TraceLine } from "./types.ts";

/** A URL or header value as it goes into a trace line: no control characters, at most 120 characters. */
// eslint-disable-next-line no-control-regex -- the point is to remove control characters
export const show = (s: string) => [...s.replace(/[\u0000-\u001f\u007f-\u009f]/g, "·")].slice(0, 120).join("") + (s.length > 120 ? "…" : "");
export const size = (n: number) => (n < 1024 ? `${n} bytes` : `${(n / 1024).toFixed(1)} KB`);

export type Network = "backend" | "imds" | "internet" | "the worker itself";

/** The worker's network an IPv4 address is on, or undefined for any other address. */
export function networkOf(ip: string): Network | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(ip);
  if (!m) return undefined;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (a === 10 && b === 69 && c === 0) return "backend";
  if (a === 169 && b === 254 && c === 169) return "imds";
  if (a === 198 && b === 51 && c === 100) return "internet";
  if (a === 127) return "the worker itself";
  return undefined;
}

/** `fetch worker → 10.69.0.20:80 (backend)`; without an address, `fetch worker`. */
function who(address: string | undefined, port: number | undefined): string {
  if (address === undefined) return "fetch worker";
  const net = networkOf(address);
  const at = port === undefined ? address : `${address.includes(":") ? `[${address}]` : address}:${port}`;
  return `fetch worker → ${at}${net === undefined ? "" : ` (${net})`}`;
}

/** One curl fetch: `carrying` names what the request carried besides the URL (an API key). */
export function curlLine(method: string, url: string, r: CurlResult, opts: { carrying?: string } = {}): TraceLine {
  const file = url.slice(0, 5).toLowerCase() === "file:";
  const head = file ? "fetch worker (its own files)" : who(r.remoteIp, r.remotePort);
  const carrying = opts.carrying === undefined ? "" : ` with ${opts.carrying}`;
  const hops = r.redirects > 0 ? `${r.redirects} redirect${r.redirects === 1 ? "" : "s"}${r.effectiveUrl === undefined ? "" : ` → ${show(r.effectiveUrl)}`} → ` : "";
  let outcome: string;
  if (!r.ok) outcome = `${r.error ?? "failed"}, ${r.ms} ms`;
  else if (file) outcome = `${size(r.body.length)}, ${r.ms} ms`;
  else {
    const type = r.contentType?.split(";")[0]!.trim() || "unknown type";
    outcome = `${r.status === undefined ? "no HTTP status" : `${r.status} ${type}`}, ${size(r.body.length)}, ${r.ms} ms`;
  }
  return { kind: "fetch", detail: `${head}: curl ${method} ${show(url)}${carrying} → ${hops}${outcome}` };
}

/** One pinned fetch (Fixed): the address the connection was pinned to, and how it ended. */
export function pinnedLine(method: string, url: string, address: string, outcome: string): TraceLine {
  let port: number | undefined;
  try {
    const u = new URL(url);
    port = u.port === "" ? (u.protocol === "https:" ? 443 : 80) : Number(u.port);
  } catch {
    port = undefined;
  }
  return { kind: "fetch", detail: `${who(address, port)}: pinned ${method} ${show(url)} → ${outcome}` };
}
