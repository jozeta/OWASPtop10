// The vendor stand-in (A08, R10): Nordvik's third parties on `nordvik` at 10.68.0.18:80, chosen by the Host header as
// a shared web host would, like partner on the stand-in internet:
//  - cdn.fjordpay.example: Fjordpay's CDN, the payment provider's checkout script and card form (vendors/cdn.ts);
//  - registry.npmjs.example: the public npm registry, which Nordvik's internal registry proxies (A08
//    dependency-confusion; vendors/npm.ts);
//  - api.fjordtext.example: Fjordtext, the paid SMS provider the portal texts its sign-in codes through (API4:2023
//    sms-cost-amplification; vendors/sms.ts).
// `/healthz` answers on the network address too, for the presenter's probe (10.68.0.10), and is not counted in
// `/__count`. State is in memory, and
// `POST /__reset` (loopback listener only, like partner's logs) puts it back as it starts.
import { standIn } from "./standin.ts";
import { CDN_HOST, createCdn } from "./vendors/cdn.ts";
import { NPM_HOST, createNpm } from "./vendors/npm.ts";
import { SMS_HOST, createSms } from "./vendors/sms.ts";

/** The Host header's name: lower-cased, port and one trailing dot stripped. */
function hostOf(header: string | undefined): string {
  return (header ?? "").trim().toLowerCase().replace(/:\d*$/, "").replace(/\.$/, "");
}

/** The IPv4 addresses the comma-separated variable `name` lists; it is required, so an empty or bad list exits. */
function addresses(name: string, what: string): Set<string> {
  const list = new Set((process.env[name] ?? "").split(",").map((a) => a.trim()).filter(Boolean));
  if (list.size === 0 || [...list].some((a) => !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(a) || a === "0.0.0.0")) {
    console.error(`vendors: ${name} must list the IPv4 addresses ${what}; refusing to start.`);
    process.exit(1);
  }
  return list;
}

// CDN_UPLOADERS: the addresses a CDN upload may come from (the attacker box, 10.68.0.20); required.
const uploaders = addresses("CDN_UPLOADERS", "a CDN upload may come from");
// SMS_CLIENTS: the addresses Fjordtext's API answers (the portal, 10.68.0.12); required.
const smsClients = addresses("SMS_CLIENTS", "Fjordtext's SMS API answers");
const cdn = createCdn(new URL("../vendors/fjordpay/v2/", import.meta.url), { uploaders });
const npm = createNpm();
const sms = createSms({ clients: smsClients });

const { app, status, start } = standIn("vendors", undefined, { networkHealth: true });
app.get("/healthz", (_req, res) => {
  res.type("text").send("ok");
});
app.use((req, res, next) => {
  const host = hostOf(req.headers.host);
  if (host === CDN_HOST) cdn.router(req, res, next);
  else if (host === NPM_HOST) npm.router(req, res, next);
  else if (host === SMS_HOST) sms.router(req, res, next);
  else next();
});
status.post("/__reset", (_req, res) => {
  cdn.reset();
  npm.reset();
  sms.reset();
  res.type("text").send("ok");
});
start();
