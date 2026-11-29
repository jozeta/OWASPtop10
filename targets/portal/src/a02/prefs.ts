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
  /** The name's bytes as the cookie holds them (UTF-8 from the form; whatever a cookie of the user's own holds). */
  name: Buffer;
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

const plainOf = (p: Prefs): Buffer => Buffer.concat([Buffer.from(`v=1&user=${p.user}&lang=${p.lang}&name=`, "utf8"), p.name, Buffer.from(`&role=${p.role}`, "utf8")]);

/** The name's bytes in an opened cookie: between `&name=` and the last `&role=`, untouched (no percent-decoding), so a re-seal keeps them. */
function nameBytes(plain: Buffer): Buffer {
  const text = plain.toString("latin1");
  const start = text.indexOf("&name=");
  const end = text.lastIndexOf("&role=");
  return start < 0 || end < start + 6 ? Buffer.alloc(0) : plain.subarray(start + 6, end);
}

/** The cookie opened (never throws): its fields, read as latin1 so a garbled one stays readable, and its name's raw bytes. */
function openPrefs(cipher: PrefsCipher, req: Request): { fields: URLSearchParams; name: Buffer } | null {
  try {
    const raw = readCookie(req, PREFS_COOKIE);
    if (!raw || raw.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
    const plain = cipher.open(Buffer.from(raw, "base64url"));
    return plain ? { fields: new URLSearchParams(plain.toString("latin1")), name: nameBytes(plain) } : null;
  } catch {
    return null;
  }
}

/** A name as the cookie holds it, for the page: UTF-8 when the bytes are, else as latin1 characters. */
function displayName(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return bytes.toString("latin1");
  }
}

/** The display name for "Hello, <name>" (the Overview and Preferences): from the signed-in user's own cookie, else undefined. */
export function greetingName(cipher: PrefsCipher, req: Request): string | undefined {
  const user = sessionUserOf(req);
  const opened = user ? openPrefs(cipher, req) : null;
  return user && opened && opened.fields.get("user") === user.username ? displayName(opened.name) : undefined;
}

/**
 * The role the back office guard decides on: the cookie's `role`, trimmed ("in case the form left
 * spaces"), when the cookie is the signed-in user's and says `customer` or `admin`; else the session's.
 */
export function roleFromPrefs(cipher: PrefsCipher): (req: Request, sessionRole: Role) => Role {
  const fromCookie = cookieRole(cipher);
  return (req, sessionRole) => fromCookie(req) ?? sessionRole;
}

/** The `role` the signed-in user's own preferences cookie says (`customer` or `admin`, trimmed), or undefined. Never throws. */
export function cookieRole(cipher: PrefsCipher): (req: Request) => Role | undefined {
  return (req) => {
    try {
      const opened = openPrefs(cipher, req);
      const user = sessionUserOf(req);
      if (!opened || !user || opened.fields.get("user") !== user.username) return undefined;
      const role = (opened.fields.get("role") ?? "").trim();
      return role === "customer" || role === "admin" ? role : undefined;
    } catch {
      return undefined;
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
    if (req.method === "POST" && !ownOriginOrNone(req, deps)) return res.status(403).type("text").send("Forbidden");
    traceSql(deps, NAME_SQL, [user.username]);
    const { rows } = await deps.db.query<{ full_name: string }>(NAME_SQL, [user.username]);
    const fullName = rows[0]?.full_name ?? user.username;
    const opened = openPrefs(cipher, req);
    const mine = opened !== null && opened.fields.get("user") === user.username;
    const current: Prefs = {
      user: user.username,
      lang: mine && opened.fields.get("lang") === "en" ? "en" : "sv",
      name: mine ? opened.name : Buffer.from(cleanName(fullName), "utf8"),
      role: user.role,
    };
    let saved = false;
    if (req.method === "POST") {
      const body = req.body as Record<string, unknown> | undefined;
      const name = body?.["name"];
      const lang = body?.["lang"];
      if (typeof name === "string") current.name = Buffer.from(cleanName(name), "utf8");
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
