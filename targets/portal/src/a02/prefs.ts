// The preferences page and its cookie (A02 encryption-mode lesson). The page and the cookie's layout are
// ordinary code; what seals and opens the cookie is the PrefsCipher a mode passes in, which is where the
// lesson's flaw lives. The layout is chosen so the lesson's blocks are simple: for Anna,
// `v=1&user=anna.berg&lang=sv&name=` is exactly 32 bytes, so her display name starts block 2 and
// `&role=…` follows it, last.
import express from "express";
import type { Request, Router } from "express";
import { sessionUserOf } from "../account.ts";
import type { Role } from "../account.ts";
import { traceSql } from "../trace.ts";
import type { PortalDeps } from "../variants/index.ts";
import { baseOf, ownOriginOrNone, readCookie } from "./http.ts";
import { prefsView } from "./views.ts";

export interface PrefsCipher {
  seal(plain: Buffer): Buffer;
  /** The plain bytes, or null for anything that does not open. */
  open(sealed: Buffer): Buffer | null;
}

export const PREFS_COOKIE = "nordvik_prefs";
const MAX_NAME_BYTES = 40;
const NAME_SQL = "SELECT id, username, full_name FROM customers WHERE username = $1";

interface Prefs {
  user: string;
  lang: "sv" | "en";
  name: string;
  role: string;
}

/** The name as the form leaves it: `&` and `=` removed and nothing else, at most 40 bytes (cut on a character boundary). */
export function cleanName(raw: string): string {
  const bytes = Buffer.from(raw.replace(/[&=]/g, ""), "utf8");
  if (bytes.length <= MAX_NAME_BYTES) return bytes.toString("utf8");
  let end = MAX_NAME_BYTES;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

const plainOf = (p: Prefs): Buffer => Buffer.from(`v=1&user=${p.user}&lang=${p.lang}&name=${p.name}&role=${p.role}`, "utf8");

/** The cookie's fields, or null when it does not open (never throws). The bytes are read as latin1: a garbled one stays readable. */
function openPrefs(cipher: PrefsCipher, req: Request): URLSearchParams | null {
  try {
    const raw = readCookie(req, PREFS_COOKIE);
    if (!raw || raw.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
    const plain = cipher.open(Buffer.from(raw, "base64url"));
    return plain ? new URLSearchParams(plain.toString("latin1")) : null;
  } catch {
    return null;
  }
}

/** A name as the cookie holds it, for the page: UTF-8 when the bytes are, else as latin1 characters. */
function displayName(latin1: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(latin1, "latin1"));
  } catch {
    return latin1;
  }
}

/**
 * The role the back office guard decides on: the cookie's `role`, trimmed ("in case the form left
 * spaces"), when the cookie is the signed-in user's and says `customer` or `admin`; else the session's.
 */
export function roleFromPrefs(cipher: PrefsCipher): (req: Request, sessionRole: Role) => Role {
  return (req, sessionRole) => {
    try {
      const fields = openPrefs(cipher, req);
      const user = sessionUserOf(req);
      if (!fields || !user || fields.get("user") !== user.username) return sessionRole;
      const role = (fields.get("role") ?? "").trim();
      return role === "customer" || role === "admin" ? role : sessionRole;
    } catch {
      return sessionRole;
    }
  };
}

export function prefsPage(deps: PortalDeps, cipher: PrefsCipher): Router {
  const router = express.Router();
  const base = baseOf(deps);

  router.all("/preferences", async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "POST") return next();
    const user = sessionUserOf(req);
    if (!user) return res.redirect(303, `${base}/login`);
    if (req.method === "POST" && !ownOriginOrNone(req)) return res.status(403).type("text").send("Forbidden");
    traceSql(deps, NAME_SQL, [user.username]);
    const { rows } = await deps.db.query<{ full_name: string }>(NAME_SQL, [user.username]);
    const fullName = rows[0]?.full_name ?? user.username;
    const fields = openPrefs(cipher, req);
    const mine = fields !== null && fields.get("user") === user.username;
    const current: Prefs = {
      user: user.username,
      lang: mine && fields.get("lang") === "en" ? "en" : "sv",
      name: mine ? (fields.get("name") ?? "") : cleanName(fullName),
      role: user.role,
    };
    let saved = false;
    if (req.method === "POST") {
      const body = req.body as Record<string, unknown> | undefined;
      const name = body?.["name"];
      const lang = body?.["lang"];
      if (typeof name === "string") current.name = cleanName(name);
      if (lang === "sv" || lang === "en") current.lang = lang;
      saved = true;
    }
    // Issued when there is none of this user's (a missing, foreign or garbled one is replaced) and on every save;
    // a cookie that is theirs is left alone (its bytes are shown, not re-sealed).
    if (!mine || saved) res.cookie(PREFS_COOKIE, cipher.seal(plainOf(current)).toString("base64url"), { path: `${base}/`, httpOnly: true, sameSite: "lax" });
    res
      .status(200)
      .type("html")
      .setHeader("cache-control", "no-store")
      .send(prefsView({ base, user: { username: user.username, role: user.role } }, { name: displayName(current.name), lang: current.lang, saved }));
  });
  return router;
}
