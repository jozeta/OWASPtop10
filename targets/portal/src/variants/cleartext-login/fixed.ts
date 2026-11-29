// Fixed: HTTPS only. A plain HTTP request on the hotel's network is answered before it is read: a GET with
// a redirect to the same path on HTTPS, anything else with a 403, so nothing but a first, empty GET ever
// crosses the Wi-Fi in the clear. HTTPS responses carry HSTS, so the browser goes straight to HTTPS from
// then on, and the session cookie is Secure (and HttpOnly), so it is never sent over HTTP.
import type { ModeFactory } from "../index.ts";
import { transportPortal } from "./transport.ts";
import type { TransportPolicy } from "./transport.ts";

export const policy: TransportPolicy = {
  formAction: "https",
  redirectToHttps: true,
  hsts: "max-age=31536000; includeSubDomains",
  cookie: { secure: true },
};

export const fixed: ModeFactory = (deps) => transportPortal(deps, policy);
