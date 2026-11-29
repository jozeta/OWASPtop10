// PORTAL_BIND: the addresses the portal listens on (compose: its nordvik address and loopback). It has no
// default and no wildcard: the portal is also on the backend network (A10), and a listener there would let the
// fetch worker, or whatever an SSRF makes it fetch, open the portal's pages.
import { isIP } from "node:net";

const WILDCARD = /^(0+(\.0+){3}|\[?(0*:)+0*\]?|0)$/;

/** The addresses in a PORTAL_BIND value; throws when it is unset, has an empty entry, a wildcard or a non-address. */
export function parseBind(value: string | undefined): string[] {
  const fail = (why: string): never => {
    throw new Error(`PORTAL_BIND ${why}`);
  };
  if (value === undefined || value.trim() === "") return fail("must list the addresses to listen on");
  const hosts = value.split(",").map((h) => h.trim());
  for (const host of hosts) {
    if (host === "") fail("has an empty entry");
    if (WILDCARD.test(host)) fail(`must not use a wildcard address (${host})`);
    if (!isIP(host)) fail(`entry ${host} is not an IP address`);
  }
  return hosts;
}
