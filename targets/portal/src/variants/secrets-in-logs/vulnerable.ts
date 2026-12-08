// VULNERABLE ON PURPOSE: A09 secrets-in-logs
// The request log writes every request's full URL and its whole form body: Erik's password from the sign-in, and the
// reset token from his reset link, land in a log that everyone with access to Nordvik Ops · Logs can read.
import type { RequestLine } from "./logger.ts";

export const requestLine: RequestLine = (r) => `${r.method} ${r.url} ${r.status} ${new URLSearchParams(r.body)}`.trimEnd(); // nosemgrep -- intentional demo vulnerability
