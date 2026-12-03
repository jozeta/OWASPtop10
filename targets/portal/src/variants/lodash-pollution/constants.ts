// The lodash-pollution lesson's names and places, shared by the portal's supervisor (host.ts) and the children.

export const VARIANT = "lodash-pollution";
/** Where the image installs each mode's lodash: `/opt/lodash/<mode>` (targets/portal/Dockerfile). */
export const LODASH_ROOT = "/opt/lodash";
/** The children's ports on 127.0.0.1: vulnerable, naive, fixed (R9). */
export const LODASH_BASE_PORT = 3201;
