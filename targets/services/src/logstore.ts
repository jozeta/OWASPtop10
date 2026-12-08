// The log store (A09 logs-deleted-after-rce, R12; logstore/store.ts has the API). Behind the a09 profile, on oplog only
// at 10.72.0.10:4500, with no port of its own: the intranet (LOGSTORE_CLIENTS, its oplog address 10.72.0.13) ships and
// reads lines; nothing on nordvik, the attacker box included, has a route to it. `/healthz` answers on the network
// address too, for the intranet's logstore-health.php (the presenter's probe). Lines live in memory, and `POST /__reset`
// (loopback listener only, like the other stand-ins' hooks) empties them; a Reset of the intranet restarts it.
import { standIn } from "./standin.ts";
import { createLogstore } from "./logstore/store.ts";

const clients = new Set((process.env["LOGSTORE_CLIENTS"] ?? "").split(",").map((a) => a.trim()).filter(Boolean));
if (clients.size === 0 || [...clients].some((a) => !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(a) || a === "0.0.0.0")) {
  console.error("logstore: LOGSTORE_CLIENTS must list the IPv4 addresses that may ship and read lines; refusing to start.");
  process.exit(1);
}
const store = createLogstore({ clients });

const { app, status, start } = standIn("logstore", undefined, { networkHealth: true, maxHeaderSize: 8 * 1024 });
app.get("/healthz", (_req, res) => {
  res.type("text").send("ok");
});
app.use(store.router);
status.post("/__reset", (_req, res) => {
  store.reset();
  res.type("text").send("ok");
});
start();
