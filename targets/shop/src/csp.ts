// Content-Security-Policy values for the shop. Ordinary, safe code: a lesson's fixed mode passes
// `strictCsp` to `createStorefront` as defence in depth; the shop's default stays `frame-ancestors`.

/**
 * A strict policy: scripts only from the shop's own files (no inline script or handler, no eval),
 * no requests to other origins (so a script cannot send data out, or `sendBeacon` it), and only the
 * presenter may frame the page.
 */
export const strictCsp = (presenterOrigin: string): string =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "connect-src 'self'",
    "img-src 'self'",
    "style-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    `frame-ancestors ${presenterOrigin}`,
  ].join("; ");
