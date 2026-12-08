// Fixed: the request log writes an allowlist of fields: the method, the route without its query, the status and the
// customer. No body field and no query is ever written, so a password or a reset token never reaches the log. The two
// values a client chooses (the path and a typed customer name) are one word each: bare when plain, else quoted and cut.
import type { RequestLine } from "./logger.ts";

/** A value written bare: a letter, digit, `_` or `/` first, then only URL-safe characters, no space, quote or `=`. */
const PLAIN = /^[\w/][\w.~%/@:+-]*$/;

/** `v` cut to `max` characters, bare when PLAIN, else JSON-quoted (so it stays one word and can't fake another field). */
const word = (v: string, max: number): string => {
  const cut = v.slice(0, max);
  return cut === v && PLAIN.test(v) ? v : JSON.stringify(cut);
};

export const requestLine: RequestLine = (r) => `${r.method} ${word(r.path, 200)} ${r.status} customer=${r.customer === undefined ? "-" : word(r.customer, 64)}`;
