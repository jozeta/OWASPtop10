// The unsigned-update lesson's portal pages (A08, R7), the same code in every mode. Nordvik Desktop, the customers'
// desktop app, updates itself from the portal's feed and reports to it:
//  - `downloads/latest.json`, `latest.json.sig` and `nordvik-desktop-4.2.1.tar.gz`: the release, made at image build
//    (release/make-release.sh), public, on every listener (plain HTTP on :80 too, which the vulnerable agents use);
//  - `api/devices/heartbeat`: the desktop agent's report, by its device token (`Authorization: Bearer …`, kept as its
//    SHA-256 in `a08_devices`): version, status and update log; the answer says whether to check for updates;
//  - `account/devices` (the sign-in's landing): Erik's devices, with `?check=now` asking the laptop to check, a GET that
//    changes nothing else; `/static/a08/devices.js` keeps the table current from `api/devices`.
// Ordinary, safe code: the lesson's flaw is how each mode of the agent checks what it downloads
// (targets/agent/src/variants/unsigned-update, the Fix diff).
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";
import type { Mode } from "../../../../../packages/trace/src/types.ts";
import { createPortal, scopeOf } from "../../account.ts";
import { traceDbError } from "../../trace.ts";
import { Safe, html, multiLine, portal } from "../../views.ts";
import type { PortalNav } from "../../views.ts";
import type { ModeFactory, PortalDeps } from "../index.ts";

/** Where the image keeps the release (targets/portal/Dockerfile's release stage). */
const releaseDir = (): string => process.env["NORDVIK_DESKTOP_DIR"] ?? "/opt/nordvik-desktop";

/** The feed's files and their types; nothing else is served from `downloads/`. */
export const FEED_FILES: Readonly<Record<string, string>> = {
  "latest.json": "application/json",
  "latest.json.sig": "application/octet-stream",
  "nordvik-desktop-4.2.1.tar.gz": "application/gzip",
};

/** The statuses a device may report; `checking` is the portal's own, from Erik's request to the report. */
export const DEVICE_STATUSES = ["online", "updated", "up to date", "checksum mismatch", "signature invalid", "update failed"] as const;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const LOG_CAP = 4096;

export const MESSAGES = {
  checking: "Your laptop will check for updates in a few seconds.",
  noLog: "no updates yet.",
} as const;

export const HEARTBEAT_SQL = `WITH old AS (SELECT scope, check_requested FROM a08_devices WHERE scope = $1 AND token_sha256 = $2 FOR UPDATE)
UPDATE a08_devices d SET version = $3, last_seen = now(),
  status = CASE WHEN old.check_requested THEN d.status ELSE $4 END,
  log = CASE WHEN old.check_requested THEN d.log ELSE $5 END,
  check_requested = false
FROM old WHERE d.scope = old.scope
RETURNING old.check_requested AS check, d.name`;
export const CHECK_SQL = "UPDATE a08_devices SET check_requested = true, status = 'checking' WHERE scope = $1 AND customer = $2";
export const LIST_SQL = `SELECT name, version, status, log, check_requested, EXTRACT(EPOCH FROM now() - last_seen)::int AS seen
FROM a08_devices WHERE scope = $1 AND customer = $2 ORDER BY name`;

interface DeviceRow {
  name: string;
  version: string;
  status: string;
  log: string;
  check_requested: boolean;
  seen: number | null;
}

const stateText = (d: DeviceRow): string => `Nordvik Desktop ${d.version} · ${d.status === "checking" ? "checking for updates…" : d.status}`;
const seenText = (s: number | null): string => (s === null ? "never" : s < 5 ? "just now" : `${s} s ago`);

function devicesPage(nav: PortalNav, devices: DeviceRow[], checking: boolean): string {
  const first = devices[0];
  return portal(
    "Devices",
    nav,
    html`<div class="head-row"><h1>Your devices</h1><a class="button compact" href="${nav.base}/account/devices?check=now">Check for updates</a></div>
${checking ? html`<p class="notice" role="status" data-device-checking>${MESSAGES.checking}</p>` : html`<p class="muted">Nordvik Desktop keeps your invoices on your computer and updates itself.</p>`}
<table class="results devices"><thead><tr><th>Device</th><th>App</th><th>Last seen</th></tr></thead>
<tbody>${devices.map((d) => html`<tr><td>${d.name}</td><td data-device-state>${stateText(d)}</td><td data-device-seen>${seenText(d.seen)}</td></tr>`)}</tbody></table>
<p class="muted small update-log-head">Update log<span data-device-nolog${first && first.log ? new Safe(" hidden") : ""}>: ${MESSAGES.noLog}</span></p>
<pre class="body update-log" data-device-log${first && first.log ? "" : new Safe(" hidden")}>${multiLine(first?.log ?? "")}</pre>
${new Safe('<script src="/static/a08/devices.js" defer></script>')}`,
    { data: { api: `${nav.base}/api/devices` } },
  );
}

export function updateRouter(deps: PortalDeps): Router {
  const scope = scopeOf(deps);
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  const p = createPortal(deps, {
    links: [{ href: "/account/devices", label: "Devices" }],
    loginNext: (_req, _next, landing) => (landing === "admin" ? landing : "account/devices"),
  });
  let reported = "";

  const router = express.Router();

  router.get("/downloads/:file", async (req: Request, res: Response) => {
    const file = String(req.params["file"] ?? "");
    const type = Object.hasOwn(FEED_FILES, file) ? FEED_FILES[file] : undefined;
    if (!type) return res.status(404).type("text").send("Not found\n");
    let body: Buffer;
    try {
      body = await readFile(join(releaseDir(), file));
    } catch {
      return res.status(404).type("text").send("Not found\n");
    }
    note(`downloads: ${file} over ${req.secure ? "HTTPS" : "HTTP"}`);
    res.set({ "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" }).send(body);
  });

  router.post("/api/devices/heartbeat", express.json({ limit: "8kb" }), async (req: Request, res: Response, next: NextFunction) => {
    const auth = /^Bearer ([\x21-\x7e]{1,200})$/.exec(req.get("authorization") ?? "");
    if (!auth) return res.status(401).json({ error: "unknown device" });
    const body = (typeof req.body === "object" && req.body !== null ? req.body : {}) as Record<string, unknown>;
    const { version, status, log } = body;
    if (typeof version !== "string" || !VERSION.test(version) || typeof status !== "string" || !(DEVICE_STATUSES as readonly string[]).includes(status) || typeof log !== "string" || Buffer.byteLength(log) > LOG_CAP) {
      return res.status(400).json({ error: "invalid report" });
    }
    try {
      const token = createHash("sha256").update(auth[1]!).digest("hex");
      const { rows } = await deps.db.query<{ check: boolean; name: string }>(HEARTBEAT_SQL, [scope, token, version, status, log]);
      const row = rows[0];
      if (!row) return res.status(401).json({ error: "unknown device" });
      if (row.check) note(`devices: told ${row.name} to check for updates`);
      else if (reported !== `${version} ${status}`) note(`devices: ${row.name} reports Nordvik Desktop ${version}, ${status}`);
      if (!row.check) reported = `${version} ${status}`;
      res.set("cache-control", "no-store").json({ check: row.check });
    } catch (err) {
      traceDbError(deps, err);
      next(err);
    }
  });

  const list = async (customer: number): Promise<DeviceRow[]> => (await deps.db.query<DeviceRow>(LIST_SQL, [scope, customer])).rows;

  router.get("/account/devices", async (req: Request, res: Response, next: NextFunction) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    try {
      const checking = req.query["check"] === "now";
      if (checking) {
        await deps.db.query(CHECK_SQL, [scope, user.id]);
        note(`devices: ${user.username} asked for an update check`);
      }
      p.send(res, devicesPage(p.nav(req), await list(user.id), checking));
    } catch (err) {
      traceDbError(deps, err);
      next(err);
    }
  });

  router.get("/api/devices", async (req: Request, res: Response, next: NextFunction) => {
    const user = p.admitted(req);
    if (!user) return res.status(401).set("cache-control", "no-store").json({ error: "sign in first" });
    try {
      const devices = (await list(user.id)).map((d) => ({ name: d.name, version: d.version, status: d.status, state: stateText(d), log: d.log, checkPending: d.check_requested, seenSecondsAgo: d.seen, seen: seenText(d.seen) }));
      res.set("cache-control", "no-store").json({ devices });
    } catch (err) {
      traceDbError(deps, err);
      next(err);
    }
  });

  router.use(p.router);
  return router;
}

const factory: ModeFactory = (deps) => updateRouter(deps);
export const UPDATE_VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "unsigned-update": { vulnerable: factory, naive: factory, fixed: factory },
};
