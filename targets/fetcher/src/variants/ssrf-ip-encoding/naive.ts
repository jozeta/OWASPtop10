// VULNERABLE ON PURPOSE: A10 ssrf-ip-encoding
// The naive fix tests the text of the link against a list of internal address spellings. curl reads
// numbers: 2130706433, 0x7f000001 and 0177.0.0.1 are all 127.0.0.1, and none of them starts with "127.".
// (The "[" at the end refuses every IPv6 spelling, so the mapped form ::ffff:127.0.0.1 never gets through.)
import type { FetchHandler } from "../../types.ts";
import { vulnerable } from "./vulnerable.ts";

/** The scheme and host of the link as written, for a trace line: control characters out, 60 characters at most. */
// eslint-disable-next-line no-control-regex -- the point is to remove control characters
const written = (url: string) => [...(/^[a-z]+:\/\/[^/?#:]*/i.exec(url)?.[0] ?? url).replace(/[\u0000-\u001f\u007f-\u009f]/g, "·")].slice(0, 60).join("");

export const naive: FetchHandler = async (req) => {
  if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(req.url)) { // nosemgrep -- intentional demo vulnerability
    return { kind: "refused", message: "We do not preview internal addresses.", trace: [{ kind: "note", detail: `naive filter: ${written(req.url)} matches the internal-address pattern → refused` }] };
  }
  const answer = await vulnerable(req);
  return { ...answer, trace: [{ kind: "note", detail: `naive filter: ${written(req.url)} does not match the internal-address pattern → allowed` }, ...answer.trace] };
};
