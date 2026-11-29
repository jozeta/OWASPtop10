// A02: the portal's certificate material, made at image build time (targets/portal/Dockerfile): the leaf key
// (0400, node), the leaf certificate for portal.nordvik.example and the lab CA's certificate. The CA's key
// is never in the image.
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
