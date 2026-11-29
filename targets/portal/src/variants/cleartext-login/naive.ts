// VULNERABLE ON PURPOSE: A02 cleartext-login
// The naive fix protects only the password: the sign-in form posts to HTTPS. The rest of the portal is
// still plain HTTP, nothing sends a visitor to HTTPS, there is no HSTS, and the session cookie has no
// Secure flag, so the browser sends the cookie over HTTP and anyone on the Wi-Fi copies it.
import type { ModeFactory } from "../index.ts";
import { transportPortal } from "./transport.ts";
import type { TransportPolicy } from "./transport.ts";

export const policy: TransportPolicy = {
  formAction: "https",
  redirectToHttps: false, // nosemgrep -- intentional demo vulnerability
  hsts: false, // nosemgrep -- intentional demo vulnerability
  cookie: { secure: false }, // nosemgrep -- intentional demo vulnerability
};

export const naive: ModeFactory = (deps) => transportPortal(deps, policy);
