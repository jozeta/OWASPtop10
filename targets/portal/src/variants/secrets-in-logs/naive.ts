// VULNERABLE ON PURPOSE: A09 secrets-in-logs
// The body's password fields are masked, but the URL is written as it came. Bypass: the reset link carries its token in
// the query (`reset/choose?token=…`), and that line still holds a token that sets Erik's password.
import type { RequestLine } from "./logger.ts";

const MASKED = ["password", "secret"];

export const requestLine: RequestLine = (r) => {
  const body = new URLSearchParams(r.body);
  for (const name of MASKED) if (body.has(name)) body.set(name, "***");
  return `${r.method} ${r.url} ${r.status} ${body}`.trimEnd(); // nosemgrep -- intentional demo vulnerability
};
