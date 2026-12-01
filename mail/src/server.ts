// Fjordpost Mail: the Nordvik customers' mail provider, as a mail catcher on `nordvik`. The portal
// posts its emails (password resets, sign-in notices) to POST /api/messages, accepted from the
// addresses in MAIL_SENDERS only; each customer reads their own mailbox after signing in with its
// own password. The attacker box reaches it on 10.68.0.15; the presenter's browser on the gateway's
// MAIL_PORT (MAIL_PUBLIC_ORIGIN), where only the presenter (PRESENTER_ORIGIN) may frame it, so a lesson
// can open a customer's mailbox in the Victim pane.
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { MAILBOXES, normalAddress } from "./mailboxes.ts";
import { createStore } from "./store.ts";
import { inboxPage, loginPage } from "./views.ts";

function fail(message: string): never {
  console.error(`mail: ${message}; refusing to start.`);
  process.exit(1);
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const listen = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/.exec(process.env["MAIL_LISTEN"] ?? "");
if (!listen || listen[1] === "0.0.0.0") fail("MAIL_LISTEN must be <specific IPv4 address>:<port>");
const host = listen[1]!;
const listenPort = Number(listen[2]);
const senders = new Set((process.env["MAIL_SENDERS"] ?? "").split(",").map((s) => s.trim()).filter(Boolean));
if (!senders.size || [...senders].some((s) => !IPV4.test(s))) fail("MAIL_SENDERS must be a comma-separated list of IPv4 addresses");
const portalPort = Number(process.env["PORTAL_PORT"] || 8082);
if (!Number.isInteger(portalPort) || portalPort < 1 || portalPort > 65535) fail("PORTAL_PORT must be a port number");
/** `http://127.0.0.1:<port>`: the only shape a lab origin has (every gateway port is on loopback). */
function loopbackOrigin(name: string): string {
  const value = process.env[name] ?? "";
  const m = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(value);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 65535) fail(`${name} must be http://127.0.0.1:<port>`);
  return value;
}
/** The presenter's origin: the only page that may frame the mail (frame-ancestors) or ask frame.js. */
const presenterOrigin = loopbackOrigin("PRESENTER_ORIGIN");
/** The mail's own origin on the gateway: the one Origin a sign-in or sign-out may carry (or none). */
const publicOrigin = loopbackOrigin("MAIL_PUBLIC_ORIGIN");

const COOKIE = "nordvik_mail_session";
const MAX_SESSIONS = 200;
const SHOWN = 10;
const MAX_SUBJECT = 200;
const MAX_TEXT = 4000;
const MAX_ADDRESS = 200;

const store = createStore();
/** Session token → mailbox address. A Map keeps insertion order, so the oldest session goes first past the cap. */
const sessions = new Map<string, string>();

const source = (req: Request) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
/** Constant-time: both sides are hashed to the same length first. */
const sameSecret = (given: string, expected: string) => timingSafeEqual(digest(given), digest(expected));

/** The session cookie's token, if the request carries one. */
function tokenOf(req: Request): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return rest.join("=");
  }
  return undefined;
}

/** The signed-in mailbox's address, or undefined. */
function sessionOf(req: Request): string | undefined {
  const token = tokenOf(req);
  return token === undefined ? undefined : sessions.get(token);
}

const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors ${presenterOrigin}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use("/static", express.static(fileURLToPath(new URL("./public", import.meta.url))));

app.get("/healthz", (_req, res) => {
  res.type("text").send("ok");
});

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

app.post(
  "/api/messages",
  (req: Request, res: Response, next: NextFunction) => {
    if (!senders.has(source(req))) return void res.status(403).json({ error: "forbidden" });
    next();
  },
  express.json({ limit: "16kb" }),
  (req: Request, res: Response) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!str(b["from"], MAX_ADDRESS) || !str(b["to"], MAX_ADDRESS) || !str(b["subject"], MAX_SUBJECT) || !str(b["text"], MAX_TEXT)) {
      return void res.status(400).json({ error: "from, to, subject and text must be strings (subject up to 200, text up to 4000 characters)" });
    }
    // Unknown recipients are dropped silently, as a real provider would not tell the sender either.
    store.add({ from: b["from"], to: b["to"], subject: b["subject"], text: b["text"] });
    res.status(202).json({ ok: true });
  },
);

const form = express.urlencoded({ extended: false, limit: "4kb" });

/**
 * A sign-in or sign-out from another page is refused: a browser's request carries an Origin, and it
 * must be the mail's own (the Victim pane's frame posts from it). Without one (the attacker box's
 * curl) it is taken, as from any mail client. Every 127.0.0.1 port is the same site, so SameSite
 * alone wouldn't stop a page on another lab port.
 */
function sameOrigin(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== publicOrigin) return void res.status(403).type("text").send("Forbidden");
  next();
}
const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

app.get("/login", (req, res) => {
  const address = typeof req.query["address"] === "string" ? req.query["address"].slice(0, MAX_ADDRESS) : "";
  // Always the form, even for a mailbox already signed in: a lesson's mailbox step opens this page and its next step
  // types the password, so a second run without a Reset must find the field (the inbox is at `./`).
  res.type("html").send(loginPage(presenterOrigin, address));
});

app.post("/login", sameOrigin, form, (req, res) => {
  const address = normalAddress(field(req, "address")).slice(0, MAX_ADDRESS);
  const secret = field(req, "secret");
  const expected = Object.hasOwn(MAILBOXES, address) ? MAILBOXES[address]! : undefined;
  // Compare even for an unknown address, so its timing doesn't tell which addresses exist.
  const ok = sameSecret(secret, expected ?? "\0no mailbox") && expected !== undefined;
  if (!ok) return void res.type("html").send(loginPage(presenterOrigin, address, "Wrong address or password."));
  // A new sign-in replaces the session this browser held, so the old cookie stops working.
  const old = tokenOf(req);
  if (old) sessions.delete(old);
  const token = randomBytes(32).toString("base64url");
  sessions.set(token, address);
  while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
  res.setHeader("Set-Cookie", `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax`);
  res.redirect(303, "./");
});

app.post("/logout", sameOrigin, (req, res) => {
  const token = tokenOf(req);
  if (token) sessions.delete(token);
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.redirect(303, "login");
});

app.get("/", (req, res) => {
  const address = sessionOf(req);
  if (!address) return void res.redirect(303, "login");
  res.type("html").send(inboxPage(presenterOrigin, address, store.inbox(address, SHOWN), portalPort));
});

app.use((_req: Request, res: Response) => {
  res.status(404).type("text").send("Not found");
});
// A malformed JSON or form body: a plain 400 (express's default page would echo the error).
app.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  void _next;
  res.status(err.status && err.status >= 400 && err.status < 500 ? err.status : 500).type("text").send("Bad request");
});

app.listen(listenPort, host, () => console.log(`Fjordpost Mail on ${host}:${listenPort}, mail accepted from ${[...senders].join(", ")}`));
