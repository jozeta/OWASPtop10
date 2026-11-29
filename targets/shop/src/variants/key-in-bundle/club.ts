// The Nordvik Club app's points API for A02's key-in-bundle (ordinary, safe code): the Club page, the
// served script (a mode's `CLUB_CONFIG` put in front of the shared `public/club/app.js`, as a build bakes
// in configuration), and `POST api/club/points`. What a mode decides is only the config it ships, whether
// it hands the key out from `api/club/config`, and its `authorize` guard (its own file).
import express from "express";
import type { Router } from "express";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { MAX_GRANT_POINTS, grantPoints, pointsOf } from "../../a02/club-ledger.ts";
import { createSessions, tokenOf } from "../../session.ts";
import type { SessionUser } from "../../session.ts";
import { createStorefront } from "../../storefront.ts";
import { clubPage, noticePage } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

export interface PointsRequest {
  /** The request body's exact bytes: what the signature covers. */
  raw: Buffer;
  /** The `X-Nordvik-Signature` header, if any. */
  signature: string | undefined;
  /** The signed-in shop user. */
  user: SessionUser;
  /** The request's `Content-Type`, `Origin` and `Host` headers (for a guard that rests on the session cookie). */
  contentType?: string | undefined;
  origin?: string | undefined;
  host?: string | undefined;
}

export interface ClubMode {
  /** What the build bakes into the served script as `CLUB_CONFIG`. */
  config: Readonly<Record<string, string>>;
  /** Answer of `GET api/club/config` to a signed-in member; no route when absent. */
  configApi?: () => object;
  /** May this request change points? */
  authorize(req: PointsRequest): boolean;
  /** The 403 message when `authorize` says no. */
  refusal: string;
}

const APP = readFileSync(new URL("../../public/club/app.js", import.meta.url), "utf8");

/** The script as served for a config, and its content-hashed file name (`app.<first 8 hex of its SHA-256>.js`). */
export function clubScript(config: Readonly<Record<string, string>>): { source: string; name: string } {
  const source = `const CLUB_CONFIG = ${JSON.stringify(config)};\n${APP}`;
  return { source, name: `app.${createHash("sha256").update(source).digest("hex").slice(0, 8)}.js` };
}

/** True when `signature` is the lower-case hex HMAC-SHA-256 of `raw` under `key`. */
export function validSignature(key: string, raw: Buffer, signature: string | undefined): boolean {
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(createHmac("sha256", key).update(raw).digest(), Buffer.from(signature, "hex"));
}

/** One sign-in for the lesson's three modes: the presenter signs Anna in once (cookie path `/v/key-in-bundle/`). */
const SESSIONS = createSessions();
const SESSION_PATH = "/v/key-in-bundle/";

const json = (res: express.Response, status: number, body: object) => res.status(status).type("json").setHeader("cache-control", "no-store").send(JSON.stringify(body));

export function keyClub(deps: ShopDeps, mode: ClubMode): Router {
  const sf = createStorefront(deps, { links: [{ href: "/club", label: "Club" }], session: { sessions: SESSIONS, path: SESSION_PATH } });
  const scope = `${deps.variant}/${deps.mode}`;
  const script = clubScript(mode.config);
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  const userOf = (req: express.Request) => sf.sessions.get(tokenOf(req));

  // "Latest" alias, as a CDN has: one link works in every mode, the hashed name is what the page loads.
  sf.router.get("/club/app.js", (_req, res) => {
    res.setHeader("cache-control", "no-store").redirect(302, script.name);
  });
  sf.router.get("/club/:file", (req, res, next) => {
    if (req.params["file"] !== script.name) return next();
    res.type("text/javascript").setHeader("cache-control", "no-store").send(script.source);
  });

  sf.router.get("/club", async (req, res) => {
    const user = userOf(req);
    if (!user) return res.redirect(303, `${sf.base}/login`);
    const member = await deps.club.findOne({ member: { $eq: user.username } });
    if (!member) return res.status(404).type("html").send(noticePage(sf.nav(req), "Nordvik Club", "You are not a Club member yet."));
    const { points, tier } = await pointsOf(deps.club, scope, member.member);
    res
      .type("html")
      .setHeader("cache-control", "no-store")
      .send(clubPage(sf.nav(req), { name: member.name, tier, points, vouchers: member.vouchers }, { scriptSrc: `club/${script.name}`, logoutAction: `${sf.base}/logout` }));
  });

  const configApi = mode.configApi;
  if (configApi) {
    sf.router.get("/api/club/config", (req, res) => {
      if (!userOf(req)) return json(res, 401, { error: "Sign in first." });
      json(res, 200, configApi());
    });
  }

  // The raw body is what the signature covers, so this route reads bytes and parses the JSON itself.
  sf.router.post("/api/club/points", express.raw({ type: () => true, limit: "16kb" }), async (req, res) => {
    const user = userOf(req);
    if (!user) return json(res, 401, { error: "Sign in first." });
    const raw: unknown = req.body;
    if (!Buffer.isBuffer(raw)) return json(res, 400, { error: "Send the request as a JSON body." });
    const signature = req.header("x-nordvik-signature");
    if (!mode.authorize({ raw, signature, user, contentType: req.header("content-type"), origin: req.header("origin"), host: req.header("host") })) {
      note(`club points refused for ${user.username}`);
      return json(res, 403, { error: mode.refusal });
    }
    let request: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw.toString("utf8"));
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new TypeError("not an object");
      request = parsed as Record<string, unknown>;
    } catch {
      return json(res, 400, { error: "The body must be a JSON object." });
    }
    const { member, points, reason } = request;
    if (typeof member !== "string" || typeof points !== "number" || !Number.isSafeInteger(points) || points < 1 || points > MAX_GRANT_POINTS) {
      return json(res, 400, { error: `Send a member name and a whole number of points from 1 to ${MAX_GRANT_POINTS}.` });
    }
    if (!(await deps.club.findOne({ member: { $eq: member } }))) return json(res, 404, { error: "No such Club member." });
    try {
      await grantPoints(deps.club, scope, member, points, typeof reason === "string" ? reason : "");
    } catch (err) {
      if (err instanceof RangeError) return json(res, 400, { error: err.message });
      throw err;
    }
    const total = await pointsOf(deps.club, scope, member);
    note(`club points: +${points} for ${member} (${user.username} asked), now ${total.points} points, ${total.tier}`);
    json(res, 200, { ok: true, member, ...total });
  });

  return sf.router;
}
