// VULNERABLE ON PURPOSE: A02 cleartext-login
// Everything is plain HTTP: the sign-in form posts to the page's own address, nothing sends a visitor to
// HTTPS, no HSTS, and the session cookie has no Secure flag. Whoever carries the traffic (here, the hotel's
// Wi-Fi) reads the password in the POST and the session cookie in every request after it.
import type { ModeFactory } from "../index.ts";
import { transportPortal } from "./transport.ts";
import type { TransportPolicy } from "./transport.ts";

export const policy: TransportPolicy = {
  formAction: "http", // nosemgrep -- intentional demo vulnerability
  redirectToHttps: false, // nosemgrep -- intentional demo vulnerability
  hsts: false, // nosemgrep -- intentional demo vulnerability
  cookie: { secure: false }, // nosemgrep -- intentional demo vulnerability
};

export const vulnerable: ModeFactory = (deps) => transportPortal(deps, policy);
