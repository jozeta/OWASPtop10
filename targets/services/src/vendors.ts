// The vendor stand-in (A08, R10): Nordvik's third parties on `nordvik` at 10.68.0.18:80, chosen by the Host header as
// a shared web host would, like partner on the stand-in internet:
//  - cdn.fjordpay.example: Fjordpay's CDN, the payment provider's checkout script and card form (vendors/cdn.ts);
//  - registry.npmjs.example: the public npm registry, which Nordvik's internal registry proxies (A08
//    dependency-confusion; vendors/npm.ts).
// `/healthz` answers on the network address too, for the presenter's probe (10.68.0.10). State is in memory, and
// `POST /__reset` (loopback listener only, like partner's logs) puts it back as it starts.
import { standIn } from "./standin.ts";
import { CDN_HOST, createCdn } from "./vendors/cdn.ts";
import { NPM_HOST, createNpm } from "./vendors/npm.ts";

/** The Host header's name: lower-cased, port and one trailing dot stripped. */
function hostOf(header: string | undefined): string {
  return (header ?? "").trim().toLowerCase().replace(/:\d*$/, "").replace(/\.$/, "");
}

const cdn = createCdn(new URL("../vendors/fjordpay/v2/", import.meta.url));
const npm = createNpm();

const { app, status, start } = standIn("vendors");
app.get("/healthz", (_req, res) => {
  res.type("text").send("ok");
});
app.use((req, res, next) => {
  const host = hostOf(req.headers.host);
  if (host === CDN_HOST) cdn.router(req, res, next);
  else if (host === NPM_HOST) npm.router(req, res, next);
  else next();
});
status.post("/__reset", (_req, res) => {
  cdn.reset();
  npm.reset();
  res.type("text").send("ok");
});
start();
