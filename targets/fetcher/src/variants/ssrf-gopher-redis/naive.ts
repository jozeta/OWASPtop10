// VULNERABLE ON PURPOSE: A10 ssrf-gopher-redis
// The naive fix refuses a list of schemes, written in lower case. URL schemes are case-insensitive and
// curl takes GOPHER:// as gopher://, so the same request in capitals passes the check.
import type { FetchHandler } from "../../types.ts";
import { vulnerable } from "./vulnerable.ts";

export const naive: FetchHandler = async (req) => {
  const { url } = req;
  if (/^(file|gopher|dict|ftp|ldap):/.test(url)) return { kind: "refused", message: "Webhooks must use http or https.", trace: [{ kind: "note", detail: `naive filter: ${url.slice(0, url.indexOf(":") + 1)} is on the list of schemes → refused` }] }; // nosemgrep -- intentional demo vulnerability
  const answer = await vulnerable(req);
  return { ...answer, trace: [{ kind: "note", detail: "naive filter: the scheme is not on the list → allowed" }, ...answer.trace] };
};
