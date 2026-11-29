// A02: the portal's certificate material, made at image build time (targets/portal/Dockerfile): the leaf key
// (0400, node), the leaf certificate for portal.nordvik.example and the lab CA's certificate. The CA's key
// is never in the image.
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface TlsFiles {
  key: Buffer;
  cert: Buffer;
  /** The lab CA's certificate (public): served at /__tls/ca.crt. */
  ca: Buffer;
}

/** Reads leaf.key, leaf.crt and ca.crt from `dir`; throws a message naming the file that is missing. */
export function loadTls(dir = "/opt/portal-tls"): TlsFiles {
  const read = (name: string): Buffer => {
    try {
      return readFileSync(join(dir, name));
    } catch (err) {
      throw new Error(`TLS file ${join(dir, name)} cannot be read (${(err as NodeJS.ErrnoException).code ?? "error"}); the image build makes it`);
    }
  };
  return { key: read("leaf.key"), cert: read("leaf.crt"), ca: read("ca.crt") };
}

const DAY_MS = 86_400_000;
/** A leaf that ends sooner than this is refused: a run of the lessons should not hit the end of it. */
export const LEAF_MIN_DAYS = 7;
const REBUILD = "rebuild the image with: docker compose build --no-cache portal";

/**
 * What is wrong with the leaf certificate, or undefined when it is good for at least LEAF_MIN_DAYS more days.
 * The lab leaf is made at image build and lasts 397 days; a cached build keeps shipping it past that.
 */
export function leafProblem(cert: Buffer, now: Date = new Date()): string | undefined {
  let ends: Date;
  try {
    ends = new Date(new X509Certificate(cert).validTo);
  } catch {
    return `the portal's TLS certificate cannot be read as a certificate; ${REBUILD}`;
  }
  if (Number.isNaN(ends.getTime())) return `the portal's TLS certificate has no usable end date; ${REBUILD}`;
  if (ends.getTime() <= now.getTime()) return `the portal's TLS certificate has expired (${ends.toISOString()}); ${REBUILD}`;
  if (ends.getTime() - now.getTime() < LEAF_MIN_DAYS * DAY_MS) return `the portal's TLS certificate ends within ${LEAF_MIN_DAYS} days (${ends.toISOString()}); ${REBUILD}`;
  return undefined;
}
