// What the victim bot does: sign in as a seeded Nordvik user and do one thing a lesson asks for,
// in a fresh browser context, then close it. The pages it visits run attacker-written JavaScript.
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode, TraceKind } from "../../packages/trace/src/types.ts";
import type { Tracer } from "../../packages/trace/src/client.ts";
import { launchWifiBrowser } from "./browser.ts";
import { isVictimAction, parseVictimCommand, VICTIM_ACTIONS, VictimCommandError } from "../../packages/trace/src/victim.ts";
import type { VictimResult, VictimRun, VictimTarget } from "../../packages/trace/src/victim.ts";

/**
 * The seeded users (targets/shop/db/init.sql; Erik has the same password in targets/portal/db/init.sql;
 * Henrik is intranet staff, targets/intranet/data/staff-accounts.php). Fake demo credentials.
 */
export const IDENTITIES: Record<string, { user: string; password: string }> = {
  admin: { user: "admin", password: "nordvik-admin-demo-only" }, // secret-scan:allow
  "erik.lund": { user: "erik.lund", password: "lingonberry-2021" }, // secret-scan:allow
  "henrik.dahl": { user: "henrik.dahl", password: "Fjord-Admin-2019" }, // secret-scan:allow
};

/** The names of each target's sign-in fields (the intranet's is its staff sign-on, targets/intranet/src/sso.php). */
export const SIGN_IN_FIELDS: Record<VictimTarget, { user: string; password: string }> = {
  shop: { user: "customer", password: "secret" },
  portal: { user: "customer", password: "secret" },
  intranet: { user: "staff", password: "secret" },
};

/** One run, from its first page load to the context's close. */
export const RUN_BUDGET_MS = 20_000;
/** How long payload beacons get to go out after the page is done. */
const SETTLE_MS = 2000;
/**
 * The longest wait for the network to go quiet. A payload that beacons on a timer keeps it busy for
 * ever; the run has done its part by then, so the wait ends and the run still counts.
 */
export const IDLE_CAP_MS = 5000;
const TYPING_DELAY_MS = 40;
const MAX_DETAIL = 1000;

export interface Ports {
  shop: number;
  portal: number;
  intranet: number;
  collector: number;
  /** Fjordpost Mail's public port (MAIL_PORT): its sign-in takes only its own origin. */
  mail: number;
}

/** Erik's Fjordpost mailbox (mail/src/mailboxes.ts): a fake demo password, the one the lessons show. */
export const MAIL_IDENTITY = { address: "erik.lund@nordvik.example", password: "kanelbulle-88" } as const; // secret-scan:allow

/** Erik's mailbox sign-in on the bot's mail forwarder, as a victim-mail fence opens it in the Victim pane. */
export const mailLoginUrl = (mailPort: number): string => `http://127.0.0.1:${mailPort}/login?address=${encodeURIComponent(MAIL_IDENTITY.address)}`;

/** The subject of the portal's reset mail (predictable-reset-token/reset-link.ts). */
const RESET_SUBJECT = "Reset your Nordvik password";

/** The actions that click a link in a reset mail, each with the one lesson whose mail it follows. */
export const RESET_LESSONS = { "erik-opens-reset-mail": "reset-host-poisoning", "erik-opens-reset-link": "secrets-in-logs" } as const;
export type ResetAction = keyof typeof RESET_LESSONS;

/** How long the bot looks for a new reset mail (the portal mails after it has answered). */
export const RESET_MAIL_WAIT_MS = 5000;

/**
 * Whether the bot may load `href` while it follows a reset mail's link in `mode` for `action`: parsed (so a user name
 * before "@" is never taken for the host, and `..` or `%2e%2e` are resolved before the path is read), then either the
 * portal's loopback origin under the action's own lesson, `/v/<RESET_LESSONS[action]>/<mode>/` (and, for a page's
 * subresources only, the portal's `/static/` stylesheet, script and font), or, for A04's action only, the collector's
 * loopback origin with a path under /oob/: its out-of-band log, which answers a plain 200 (A04's poisoned link lands
 * there; A09's link never leaves the portal). Never another lesson's portal pages (token-in-localstorage's help page
 * runs any script its link carries), the collector's loot pages (`/`, `/log.txt`, `/loot/…`, D2) or its redirecting
 * /phish/ and /csrf/ pages. A string prefix check would pass `http://127.0.0.1:8082@elsewhere/`.
 */
function labLink(href: string, ports: Ports, mode: VictimRun["mode"], subresource = false, action: ResetAction = "erik-opens-reset-mail"): URL | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.origin === `http://127.0.0.1:${ports.portal}`) {
    if (url.pathname.startsWith(`/v/${RESET_LESSONS[action]}/${mode}/`)) return url;
    return subresource && url.pathname.startsWith("/static/") ? url : null;
  }
  if (action === "erik-opens-reset-mail" && url.origin === `http://127.0.0.1:${ports.collector}` && url.pathname.startsWith("/oob/")) return url;
  return null;
}

/**
 * Looks for the new reset mail with `probe` every `everyMs` until it finds one or `budgetMs` has passed, then answers
 * the RunError "no reset mail for this mode". The clock and the sleep are parameters so a unit test takes no time.
 */
export async function waitForResetMail<T>(
  probe: () => Promise<T | undefined>,
  opts: { budgetMs?: number; everyMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const { budgetMs = RESET_MAIL_WAIT_MS, everyMs = 250, now = Date.now, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = opts;
  const until = now() + budgetMs;
  for (;;) {
    const found = await probe();
    if (found !== undefined) return found;
    if (now() >= until) throw new RunError("no reset mail for this mode");
    await sleep(everyMs);
  }
}

/** The minimal part of Playwright's Route that resetLinkRoute uses (so a unit test can pass a fake). */
export interface LinkRoute<A extends { status(): number }> {
  request(): { url(): string; isNavigationRequest(): boolean };
  abort(code?: string): Promise<void>;
  fetch(options: { maxRedirects: number }): Promise<A>;
  fulfill(options: { response: A }): Promise<void>;
}

/**
 * The route handler for every request while the reset mail's link opens. Playwright runs a route handler only for the
 * first URL of a redirect chain, so the handler fetches each request itself without following redirects: a request
 * outside labLink's rule is aborted unsent, and an answer that redirects (3xx) is aborted too and reported through
 * `onRedirect`, so the bot never requests a redirect's target. Anything else is handed to the page as it came.
 */
export function resetLinkRoute<A extends { status(): number }>(ports: Ports, mode: VictimRun["mode"], onRedirect: (from: string) => void, action: ResetAction = "erik-opens-reset-mail"): (route: LinkRoute<A>) => Promise<void> {
  return routeWithin((url, subresource) => labLink(url, ports, mode, subresource, action) !== null, onRedirect);
}

/** A route handler that sends only what `allowed` admits (unsent otherwise) and never follows a redirect (see above). */
function routeWithin<A extends { status(): number }>(allowed: (url: string, subresource: boolean) => boolean, onRedirect: (from: string) => void): (route: LinkRoute<A>) => Promise<void> {
  return async (route) => {
    const request = route.request();
    const url = request.url();
    if (!allowed(url, !request.isNavigationRequest())) return route.abort("blockedbyclient");
    const response = await route.fetch({ maxRedirects: 0 });
    if (response.status() >= 300 && response.status() < 400) {
      onRedirect(url);
      return route.abort("blockedbyclient");
    }
    return route.fulfill({ response });
  };
}

/** The one lesson whose Chat review `admin-reviews-chats` opens (LLM05). */
export const CHAT_REVIEW_LESSON = "chat-reply-xss";
/** Chat review under the lesson's mode base (targets/portal/src/variants/chat-reply-xss/review.ts). */
export const chatReviewUrl = (base: string): string => new URL("office/chats", base).href;

/**
 * Whether the bot may load `href` while Chat review is open for `mode` (P-F6): parsed, then the portal's loopback origin
 * under `/v/chat-reply-xss/<mode>/` (the page, and what it loads from there), the portal's `/static/` as a page's
 * subresource, or the collector's `/oob/<mode>/` as a page's subresource only (the payload's beacon: an out-of-band log
 * that answers a plain 200). Never another lesson's or mode's pages, the collector's loot pages, log or redirecting
 * pages, or anything else.
 */
function chatReviewLink(href: string, ports: Ports, mode: VictimRun["mode"], subresource: boolean): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.origin === `http://127.0.0.1:${ports.portal}`) {
    return url.pathname.startsWith(`/v/${CHAT_REVIEW_LESSON}/${mode}/`) || (subresource && url.pathname.startsWith("/static/"));
  }
  return subresource && url.origin === `http://127.0.0.1:${ports.collector}` && url.pathname.startsWith(`/oob/${mode}/`);
}

/** The route handler for every request while Chat review is open: chatReviewLink's rule, no redirect followed. */
export function chatReviewRoute<A extends { status(): number }>(ports: Ports, mode: VictimRun["mode"], onRedirect: (from: string) => void): (route: LinkRoute<A>) => Promise<void> {
  return routeWithin((url, subresource) => chatReviewLink(url, ports, mode, subresource), onRedirect);
}

/** The reset mail's link as the bot will open it, or a RunError "the link leaves the lab" (A04 R11, P9). */
export function resetMailLink(href: string, ports: Ports, mode: VictimRun["mode"], action: ResetAction = "erik-opens-reset-mail"): string {
  const url = labLink(href, ports, mode, false, action);
  if (url === null) throw new RunError("the link leaves the lab");
  return url.href;
}

export class RunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunError";
  }
}

/** A target's mode base on the bot's loopback forwarder (`port` is the target's): the same URL the presenter's browser uses. */
export const modeBase = (port: number, variant: string, mode: Mode): string => `http://127.0.0.1:${port}/v/${variant}/${mode}/`;

/** The URL `path` resolves to under `base`, or null unless it is the mode's login page (with any query). */
export function linkUrl(base: string, path: string): string | null {
  let url: URL;
  try {
    url = new URL(path, base);
  } catch {
    return null;
  }
  const login = `${base}login`;
  return url.href === login || url.href.startsWith(`${login}?`) ? url.href : null;
}

/**
 * Where each target sends each identity after a good sign-in (the shop's storefront.ts, the portal's
 * account.ts, the intranet's directory at the mode base): a failed one stays on the sign-in page.
 */
export const LANDING: Record<VictimTarget, Record<string, string>> = {
  shop: { admin: "admin", "erik.lund": "account" },
  portal: { "erik.lund": "invoices", admin: "admin" },
  intranet: { "henrik.dahl": "" },
};

/** The actions whose path names a collector page. */
type AttackerPageAction = "erik-opens-attacker-page" | "erik-follows-attacker-link" | "henrik-follows-attacker-link" | "erik-plays-attacker-game";

/**
 * The collector page `path` (`<kind>/<page>`, one that `action` allows) names, for the lesson's mode,
 * on the collector's loopback forwarder: `http://127.0.0.1:<collector>/<path>/<mode>`. Anything else
 * is a RunError.
 */
export function attackerPageUrl(collectorPort: number, path: string, mode: Mode, action: AttackerPageAction = "erik-opens-attacker-page"): string {
  const refuse = () =>
    new RunError(action === "erik-opens-attacker-page" ? "the attacker page must be a collector csrf page for the lesson's mode" : "the attacker link must be a collector page this action allows, for the lesson's mode");
  if (!VICTIM_ACTIONS[action].path.test(path) || !(MODES as readonly string[]).includes(mode)) throw refuse();
  const origin = `http://127.0.0.1:${collectorPort}`;
  const url = new URL(`/${path}/${mode}`, origin);
  if (url.origin !== origin || url.pathname !== `/${path}/${mode}`) throw refuse();
  return url.href;
}

/**
 * Whether `url` is off the portal's origin: only there is a sign-in form the attacker's look-alike
 * (the portal's own login form never counts). An unparsable URL is not.
 */
export function offPortal(portalBase: string, url: string): boolean {
  try {
    return new URL(url).origin !== new URL(portalBase).origin;
  } catch {
    return false;
  }
}

/**
 * Whether `url` is a sign-in page on the portal's origin, in any mode or none (`…/login`, any query):
 * back on one after a sign-in, the sign-in failed, whichever mode's login the `next` named.
 */
export function onPortalLogin(portalBase: string, url: string): boolean {
  try {
    const u = new URL(url);
    return u.origin === new URL(portalBase).origin && u.pathname.endsWith("/login");
  } catch {
    return false;
  }
}

/** Each fixation target's sign-in page, under the mode base. */
const SIGN_IN_PATHS: Partial<Record<VictimTarget, string>> = { portal: "login", intranet: "sso/login" };

/**
 * Whether `url` is `target`'s sign-in page under `base` (any query): `login` on the portal,
 * `sso/login` on the intranet. Where an attacker's fixation link must lead before the victim types
 * anything.
 */
export function onSignInPage(base: string, url: string, target: VictimTarget): boolean {
  const path = SIGN_IN_PATHS[target];
  if (path === undefined) return false;
  try {
    const u = new URL(url);
    const b = new URL(base);
    return u.origin === b.origin && u.pathname === `${b.pathname}${path}`;
  } catch {
    return false;
  }
}

/** Whether `url` is the page `path` names under `base` (any query). */
export function landedOn(base: string, url: string, path: string): boolean {
  const bare = (p: string) => (p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p);
  try {
    return bare(new URL(url).pathname) === bare(new URL(path, base).pathname);
  } catch {
    return false;
  }
}

/** The portal as the hotel's guests reach it: by its own name, over plain HTTP, through the Wi-Fi proxy. */
export const wifiBase = (variant: string, mode: Mode): string => `http://portal.nordvik.example/v/${variant}/${mode}/`;
/** Where the lab CA is served (the portal's own address, not through the proxy). */
const CA_URL = "http://10.68.0.12:3000/__tls/ca.crt";

/** The lab CA, from the portal directly: what the hotel hands its guests to install. */
async function fetchCa(): Promise<string> {
  const res = await fetch(CA_URL, { signal: AbortSignal.timeout(5000) }); // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request -- the lab CA, fetched directly from the portal's fixed nordvik address, never through the Wi-Fi proxy; the attacker box has no effective raw-socket capability
  if (!res.ok) throw new RunError(`the lab CA is not there — the portal answered ${res.status}`);
  return res.text();
}

/** Who signs in, as the bot's failure messages name them. */
const WHO_NAMES: Record<string, string> = { admin: "the admin", "erik.lund": "Erik", "henrik.dahl": "Henrik" };

const VARIANT = /^[a-z0-9-]{1,64}$/;

/** Checks a POST /run body: a known action (with the path its pattern allows), a variant id and a mode. */
export function parseRun(body: unknown): VictimRun {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new RunError("the run must be a JSON object");
  const { action, path, variant, mode } = body as Record<string, unknown>;
  if (typeof action !== "string" || !isVictimAction(action)) throw new RunError("unknown action");
  if (path !== undefined && typeof path !== "string") throw new RunError("the path must be text");
  if (typeof variant !== "string" || !VARIANT.test(variant)) throw new RunError("bad variant");
  if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) throw new RunError("bad mode");
  // A reset-mail action clicks links for its own lesson only.
  if (Object.hasOwn(RESET_LESSONS, action) && RESET_LESSONS[action as ResetAction] !== variant) throw new RunError(`${action} belongs to the ${RESET_LESSONS[action as ResetAction]} lesson`);
  // So does the chat review: no other lesson has the page.
  if (action === "admin-reviews-chats" && variant !== CHAT_REVIEW_LESSON) throw new RunError(`${action} belongs to the ${CHAT_REVIEW_LESSON} lesson`);
  try {
    const command = parseVictimCommand(path === undefined ? action : `${action} ${path}`);
    return { ...command, variant, mode: mode as Mode };
  } catch (err) {
    if (err instanceof VictimCommandError) throw new RunError(err.message);
    throw err;
  }
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MAX_DETAIL);
/** Signs in on `target`'s login form, which `page` shows, and waits for the page that follows. */
async function signIn(page: Page, who: string, typed: boolean, target: VictimTarget): Promise<void> {
  const id = IDENTITIES[who]!;
  const fields = SIGN_IN_FIELDS[target];
  const loaded = page.waitForEvent("load");
  loaded.catch(() => {}); // awaited below; this only keeps a failed step from leaving it unhandled
  if (typed) {
    // Real key presses (fill() fires no keydown), as a person types: a keylogger sees them.
    const user = page.locator(`[name=${fields.user}]`);
    await user.click();
    await user.pressSequentially(id.user, { delay: TYPING_DELAY_MS });
    await user.press("Tab");
    await page.keyboard.type(id.password, { delay: TYPING_DELAY_MS });
    await page.keyboard.press("Enter");
  } else {
    await page.fill(`[name=${fields.user}]`, id.user);
    await page.fill(`[name=${fields.password}]`, id.password);
    await page.press(`[name=${fields.password}]`, "Enter");
  }
  await loaded;
}

/**
 * Logs where the sign-in landed (the path, with the query when `withQuery`), and fails the run unless
 * that is `who`'s own page on `target` (CR1).
 */
function checkSignedIn(page: Page, who: string, target: VictimTarget, base: string, log: string[], withQuery = false, landingPath?: string): void {
  const url = new URL(page.url());
  log.push(`signed in → ${withQuery ? url.pathname + url.search : url.pathname}`);
  const landing = landingPath ?? LANDING[target][who];
  if (landing !== undefined && landedOn(base, page.url(), landing)) return;
  // A landing named by the action itself is a guess about the lesson's page: say where it went when it was not a sign-in page.
  if (landingPath !== undefined && !onPortalLogin(base, page.url())) {
    throw new RunError(`${WHO_NAMES[who]} signed in but landed on ${oneLine(url.pathname)}, not ${landingPath} — check the lesson's landing page`);
  }
  throw new RunError(`${WHO_NAMES[who]}'s sign-in failed — reset the ${target}`);
}

/** Opens a login page, and fails the run at once when it isn't there (no form to wait for). */
async function openLogin(page: Page, url: string, who: string, target: VictimTarget): Promise<void> {
  const res = await page.goto(url);
  if (!res?.ok()) throw new RunError(`${WHO_NAMES[who]}'s sign-in failed — the ${target}'s login page answered ${res?.status() ?? "nothing"}`);
}

const STEP_MS = 3000;
/** How long the reset mail's link gets to load after the click. */
const LINK_LOAD_MS = 5000;
/** The prize game: the longest wait for its frame to load, and the wait after the click (a form post in the frame). */
const GAME_FRAME_MS = 5000;
const GAME_AFTER_CLICK_MS = 1000;
const SHARE_INVOICE = "NV-2021-0187";
const SHARE_BUTTON = "Share with your accountant";
/**
 * What `[data-share-link]` holds: the token alone. random-share-link's Vulnerable gives up to 14 lower-case hex
 * digits (Math.random), Naive exactly 4 (randomBytes(2)), Fixed 22 base64url characters (randomBytes(16)).
 */
const SHARE_TOKEN = /^(?:[0-9a-f]{4,14}|[A-Za-z0-9_-]{22})$/;

/** Runs one wait for an element, and names it in the failure instead of Playwright's own text. */
async function need<T>(what: string, wait: () => Promise<T>): Promise<T> {
  try {
    return await wait();
  } catch (err) {
    if (err instanceof RunError) throw err;
    throw new RunError(`${what} did not show within ${STEP_MS / 1000} s`);
  }
}

/** The share links on the page now (empty while the page is between loads). */
async function shareLinks(page: Page): Promise<string[]> {
  return (await page.locator("[data-share-link]").allTextContents().catch(() => [])).map((t) => t.trim()).filter(Boolean);
}

/** Waits for a share link that was not on the page before the click, and returns its text. */
async function newShareLink(page: Page, before: string[]): Promise<string> {
  const until = Date.now() + STEP_MS;
  for (;;) {
    const fresh = (await shareLinks(page)).filter((t) => !before.includes(t));
    if (fresh.length > 0) return fresh.at(-1)!;
    if (Date.now() > until) throw new RunError(`the new share link did not show within ${STEP_MS / 1000} s`);
    await page.waitForTimeout(100);
  }
}

/** Waits for the network to go quiet, at most IDLE_CAP_MS, then SETTLE_MS for payload beacons. */
async function settle(page: Page): Promise<void> {
  // Only the timeout is swallowed (Playwright's TimeoutError): a closed page still fails the run.
  await page.waitForLoadState("networkidle", { timeout: IDLE_CAP_MS }).catch((err: unknown) => {
    if (!(err instanceof Error && err.name === "TimeoutError")) throw err;
  });
  await page.waitForTimeout(SETTLE_MS);
}

/** The portal's answer to a reset request (predictable-reset-token/reset-link.ts's SENT), for a customer and a stranger alike. */
const RESET_SENT = "If that customer exists, we have emailed a link.";

/** Signs Erik in to his Fjordpost mailbox on the mail forwarder; the page is his inbox afterwards. */
async function signInToMail(page: Page, ports: Ports, log: string[]): Promise<void> {
  const opened = await page.goto(mailLoginUrl(ports.mail));
  if (!opened?.ok()) throw new RunError(`Erik's mailbox did not open — Fjordpost Mail answered ${opened?.status() ?? "nothing"}`);
  const signedIn = page.waitForEvent("load");
  signedIn.catch(() => {}); // awaited below
  await page.fill("[name=address]", MAIL_IDENTITY.address);
  await page.fill("[name=secret]", MAIL_IDENTITY.password);
  await page.press("[name=secret]", "Enter");
  await signedIn;
  if ((await page.locator("form.who").count()) === 0) throw new RunError("Erik's mailbox sign-in failed — reset the portal");
  log.push("signed in to Fjordpost Mail");
}

/** The inbox's reset mails (newest first) whose text names `where`, the mode's reset page. */
const resetMails = (page: Page, where: string) => page.locator("ol.messages > li").filter({ has: page.locator("h2", { hasText: RESET_SUBJECT }) }).filter({ hasText: where });

/** The links in the inbox's reset mails that name `where`, newest first (each link's text is its address). */
async function resetHrefs(page: Page, where: string): Promise<string[]> {
  const hrefs = await resetMails(page, where).locator("p.text a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  return hrefs.filter((h) => h.includes(where));
}

/**
 * Opens `mail` and clicks its first link whose text holds `text`: a real click on the link the portal mailed, checked
 * before the click and again where it lands (labLink for `action`). Every request while the link opens, from this page
 * or any other page of the run's context (a popup the landed page opens, a new tab), goes through resetLinkRoute: one
 * outside the rule is never sent, and a redirect is never followed (its target is never requested). Any other page is
 * closed as it opens, and WebSockets are refused (a route never sees them).
 */
async function clickResetLink(page: Page, mail: Locator, text: string, ports: Ports, run: VictimRun, action: ResetAction, log: string[]): Promise<void> {
  if (!(await mail.locator("details").evaluate((d) => (d as HTMLDetailsElement).open))) await mail.locator("summary").click();
  const link = mail.locator("p.text a").filter({ hasText: text }).first();
  if ((await link.count()) === 0) throw new RunError("no reset mail for this mode");
  resetMailLink((await link.getAttribute("href")) ?? "", ports, run.mode, action);
  log.push(`opened "${RESET_SUBJECT}"`);
  let redirected = false;
  const context = page.context();
  await context.route("**/*", resetLinkRoute(ports, run.mode, () => (redirected = true), action));
  await context.routeWebSocket(/.*/, (ws) => ws.close());
  context.on("page", (other) => {
    log.push("closed a page the link opened");
    void other.close().catch(() => {});
  });
  const followed = page.waitForEvent("load");
  followed.catch(() => {}); // awaited below
  await link.click();
  // A refused navigation never loads: then the mail page is still there, and the checks below say so.
  await Promise.race([followed, page.waitForTimeout(LINK_LOAD_MS)]);
  if (redirected) throw new RunError("the link redirects, and Erik's browser did not follow it");
  const landed = page.url();
  if (labLink(landed, ports, run.mode, false, action) === null) throw new RunError("the link leaves the lab");
  log.push(`clicked the link → ${oneLine(landed)}`);
  await page.waitForTimeout(SETTLE_MS);
}

async function steps(page: Page, run: VictimRun, base: string, ports: Ports, log: string[]): Promise<void> {
  const { who, target } = VICTIM_ACTIONS[run.action];
  if (run.action === "admin-reads-support") {
    await page.goto(new URL("login", base).href);
    await signIn(page, who, false, target);
    checkSignedIn(page, who, target, base, log);
    const res = await page.goto(new URL("admin/support", base).href);
    log.push(`opened admin/support → ${res?.status() ?? "no answer"}`);
    if (landedOn(base, page.url(), "login")) throw new RunError("the admin's session didn't reach the support inbox — reset the shop");
    await settle(page);
    return;
  }
  if (run.action === "admin-reviews-chats") {
    // LLM05 chat-reply-xss (P-F6): the admin signs in to the lesson's back office, then opens Chat review, whose replies
    // carry whatever the mode lets through. From the review on, every request of the run goes through chatReviewRoute
    // (the lesson's own pages for this mode, the portal's /static/, and the collector's /oob/<mode>/ for the page's own
    // requests): nothing else is sent and no redirect is followed; any other page is closed as it opens and WebSockets
    // are refused. The run waits for the page's load, then SETTLE_MS for its requests.
    await openLogin(page, new URL("login", base).href, who, target);
    await signIn(page, who, false, target);
    checkSignedIn(page, who, target, base, log);
    let redirected = false;
    const context = page.context();
    await context.route("**/*", chatReviewRoute(ports, run.mode, () => (redirected = true)));
    await context.routeWebSocket(/.*/, (ws) => ws.close());
    context.on("page", (other) => {
      log.push("closed a page the review opened");
      void other.close().catch(() => {});
    });
    const res = await page.goto(chatReviewUrl(base)).catch((err: unknown) => {
      if (redirected) throw new RunError("the admin's session didn't reach Chat review — reset the portal");
      throw err;
    });
    log.push(`opened office/chats → ${res?.status() ?? "no answer"}`);
    if (!res?.ok()) throw new RunError(`Chat review answered ${res?.status() ?? "nothing"}`);
    await page.waitForTimeout(SETTLE_MS);
    return;
  }
  if (run.action === "erik-opens-attacker-page") {
    // Checked before anything loads: only a collector csrf page for this mode.
    const attackerPage = attackerPageUrl(ports.collector, run.path ?? "", run.mode);
    await openLogin(page, new URL("login", base).href, who, target);
    await signIn(page, who, false, target);
    checkSignedIn(page, who, target, base, log);
    const res = await page.goto(attackerPage);
    // The page may submit a form or load images on the portal: let that finish before moving on.
    await settle(page);
    log.push(`opened the attacker's page → ${res?.status() ?? "no answer"}`);
    const account = await page.goto(new URL("account", base).href);
    log.push(`account → ${account?.status() ?? "no answer"}`);
    return;
  }
  if (run.action === "erik-plays-attacker-game") {
    // The clickjacking lesson (R11, R24): a real mouse click on the bait, which lets it through to the
    // portal's frame beneath (a synthetic click cannot reach a frame of another origin). Checked before
    // anything loads: only Erik's prize pages for this mode, never the build views.
    const game = attackerPageUrl(ports.collector, run.path ?? "", run.mode, run.action);
    await openLogin(page, new URL("login", base).href, who, target);
    await signIn(page, who, false, target);
    // The clickjacking lesson's customers land on the Overview (its request card).
    checkSignedIn(page, who, target, base, log, false, "overview");
    const res = await page.goto(game);
    log.push(`opened ${run.path} → ${res?.status() ?? "no answer"}`);
    if (!res?.ok()) throw new RunError(`the prize game answered ${res?.status() ?? "nothing"}`);
    const frame = await need("the prize game's frame", async () => (await page.locator("#target").elementHandle({ timeout: STEP_MS }))?.contentFrame());
    if (!frame) throw new RunError("the prize game has no frame");
    // The page's load already waits for its frame; a refused frame loads Chromium's error page instead.
    await frame.waitForLoadState("load", { timeout: GAME_FRAME_MS }).catch((err: unknown) => {
      if (!(err instanceof Error && err.name === "TimeoutError")) throw err;
    });
    const bait = await need("the prize button", () => page.locator("#bait").boundingBox({ timeout: STEP_MS }));
    if (!bait) throw new RunError("the prize button is not on screen");
    await page.mouse.click(bait.x + bait.width / 2, bait.y + bait.height / 2);
    log.push("clicked the prize button");
    await page.waitForTimeout(GAME_AFTER_CLICK_MS);
    // The portal's address when it let itself be framed, chrome-error://… when it refused (frame-ancestors).
    log.push(`frame: ${oneLine(frame.url())}`);
    return;
  }
  if (run.action === "erik-follows-attacker-link" || run.action === "henrik-follows-attacker-link") {
    // The session-fixation lessons: the attacker's link (a collector page that only redirects) must
    // land on the target's sign-in page under the mode base; there the victim signs in, typed.
    // Checked before anything loads: only a collector page this action allows, for this mode.
    const link = attackerPageUrl(ports.collector, run.path ?? "", run.mode, run.action);
    const res = await page.goto(link);
    if (!onSignInPage(base, page.url(), target)) throw new RunError(`the link did not lead to the sign-in page → ${oneLine(page.url())}`);
    if (!res?.ok()) throw new RunError(`${WHO_NAMES[who]}'s sign-in failed — the ${target}'s login page answered ${res?.status() ?? "nothing"}`);
    await signIn(page, who, true, target);
    checkSignedIn(page, who, target, base, log, true);
    await page.waitForTimeout(SETTLE_MS);
    return;
  }
  if (run.action === "erik-signs-in-on-wifi") {
    // Every request of this run goes through the attacker's proxy, in the clear until the portal says otherwise.
    const wifi = wifiBase(run.variant, run.mode);
    const res = await page.goto(`${wifi}login`).catch((err: unknown) => {
      throw new RunError(`the hotel Wi-Fi did not answer — ${oneLine(err instanceof Error ? (err.message.split("\n")[0] ?? "") : String(err)).slice(0, 160)}`);
    });
    if (!res?.ok()) throw new RunError(`${WHO_NAMES[who]}'s sign-in failed — the portal's login page answered ${res?.status() ?? "nothing"}`);
    await signIn(page, who, true, target);
    checkSignedIn(page, who, target, wifi, log, false, "overview");
    // The second plain visit (a bookmark): the lessons on HSTS and cookies need it.
    const again = await page.goto(`${wifi}invoices`);
    log.push(`opened invoices → ${again?.status() ?? "no answer"}`);
    if (!again?.ok() || !landedOn(wifi, page.url(), "invoices")) throw new RunError(`the second visit did not reach the invoices → ${again?.status() ?? "no answer"} ${oneLine(new URL(page.url()).pathname)}`);
    await page.waitForTimeout(SETTLE_MS);
    return;
  }
  if (run.action === "erik-shares-invoice") {
    await openLogin(page, new URL("login", base).href, who, target);
    await signIn(page, who, false, target);
    checkSignedIn(page, who, target, base, log, false, "invoices");
    const list = await page.goto(new URL("invoices", base).href);
    log.push(`opened invoices → ${list?.status() ?? "no answer"}`);
    // His latest open invoice, by its number: the Share button in that invoice's own row.
    if (!list?.ok()) throw new RunError(`the invoices page answered ${list?.status() ?? "nothing"}`);
    const row = page.locator("tr, li, article", { hasText: SHARE_INVOICE }).filter({ has: page.getByRole("button", { name: SHARE_BUTTON }) }).last();
    const before = await shareLinks(page);
    await need(`the "${SHARE_BUTTON}" button of invoice ${SHARE_INVOICE}`, () => row.getByRole("button", { name: SHARE_BUTTON }).click({ timeout: STEP_MS }));
    const link = await newShareLink(page, before);
    if (!SHARE_TOKEN.test(link)) throw new RunError("the share link carries no token");
    log.push(`share link: ${oneLine(link)}`);
    return;
  }
  if (run.action === "erik-opens-reset-mail") {
    // A04 reset-host-poisoning: Erik signs in to his own mailbox at Fjordpost Mail, opens the newest reset mail for the
    // lesson's mode, and clicks its link: a real click on the link the portal mailed, wherever the request that made it
    // said. Checked before the click and again where it lands: the lesson's own pages for this mode on the portal, or the
    // collector's /oob/, never /loot/.
    await signInToMail(page, ports, log);
    const where = `/v/${run.variant}/${run.mode}/reset/choose`;
    // The inbox lists the newest first; the newest reset mail that names this mode's reset page.
    const mail = resetMails(page, where).first();
    if ((await mail.count()) === 0) throw new RunError("no reset mail for this mode");
    await clickResetLink(page, mail, where, ports, run, "erik-opens-reset-mail", log);
    return;
  }
  if (run.action === "erik-opens-reset-link") {
    // A09 secrets-in-logs (R8): Erik asks the lesson's portal for his own reset link, finds the new mail for this mode
    // in his mailbox (the portal mails after it has answered, so the bot looks again for up to RESET_MAIL_WAIT_MS), and
    // clicks its link. He stops on the page that asks for a new password, so the token stays live. The mails already
    // there are noted first, so an older link is never taken for the new one; the link is followed only to the lesson's
    // own pages for this mode (labLink).
    const action = "erik-opens-reset-link";
    const where = `/v/${run.variant}/${run.mode}/reset/choose`;
    await signInToMail(page, ports, log);
    const before = new Set(await resetHrefs(page, where));
    const asked = await page.goto(new URL("reset", base).href);
    if (!asked?.ok()) throw new RunError(`the reset page answered ${asked?.status() ?? "nothing"}`);
    const sent = page.waitForEvent("load");
    sent.catch(() => {}); // awaited below
    await page.fill(`[name=${SIGN_IN_FIELDS.portal.user}]`, IDENTITIES[who]!.user);
    await page.press(`[name=${SIGN_IN_FIELDS.portal.user}]`, "Enter");
    await sent;
    if ((await page.getByText(RESET_SENT).count()) === 0) throw new RunError("the portal did not take the reset request — reset the portal");
    log.push(`asked for a reset link for ${IDENTITIES[who]!.user}`);
    const inbox = new URL("/", mailLoginUrl(ports.mail)).href;
    const href = await waitForResetMail(async () => {
      await page.goto(inbox);
      return (await resetHrefs(page, where)).find((h) => !before.has(h));
    });
    const mail = resetMails(page, where).filter({ hasText: href }).first();
    await clickResetLink(page, mail, href, ports, run, action, log);
    return;
  }
  if (run.action === "erik-opens-help-link") {
    // The plain app's own sign-in page and its account page; then the help link, in the same page.
    const help = new URL(run.path ?? "", base).href;
    if (!help.startsWith(`${base}help#q=`)) throw new RunError("the link leaves the app's help page");
    await openLogin(page, new URL("app/login", base).href, who, target);
    await signIn(page, who, false, target);
    checkSignedIn(page, who, target, base, log, false, "app");
    const opened = await page.goto(help);
    log.push(`opened help → ${opened?.status() ?? "no answer"} ${new URL(page.url()).pathname}`);
    if (!opened?.ok()) throw new RunError(`the help page answered ${opened?.status() ?? "nothing"}`);
    if (!landedOn(base, page.url(), "help") || !page.url().includes("#q=")) throw new RunError(`the help link landed on ${oneLine(new URL(page.url()).pathname)}, not help`);
    await settle(page);
    return;
  }
  // erik-follows-link and erik-follows-portal-link: the link must stay on the mode's login page.
  const url = linkUrl(base, run.path ?? "");
  if (url === null) throw new RunError("the link leaves the mode's login page");
  if (run.action === "erik-follows-link") {
    await page.goto(url);
    await signIn(page, who, true, target);
    checkSignedIn(page, who, target, base, log);
    await page.waitForTimeout(SETTLE_MS);
    return;
  }
  // erik-follows-portal-link: he goes wherever the sign-in sends him (the open-redirect lessons' `next`).
  await openLogin(page, url, who, target);
  await signIn(page, who, true, target);
  // Back on a sign-in of the portal's (a wrong password, or a `next` that leads to any mode's login) is never a sign-in.
  if (onPortalLogin(base, page.url())) {
    throw new RunError(`${WHO_NAMES[who]}'s sign-in failed — reset the portal`);
  }
  log.push(`signed in → ${page.url()}`);
  // The look-alike: off the portal's origin and asking for the same two fields.
  const lookAlike = offPortal(base, page.url()) && (await page.locator("[name=customer]").count()) > 0 && (await page.locator("[name=secret]").count()) > 0;
  if (lookAlike) {
    // "Your session has expired": a person signs in again, once.
    await signIn(page, who, true, target);
    log.push(`signed in again → ${page.url()}`);
  }
  await page.waitForTimeout(SETTLE_MS);
}

const CLEANUP_MS = 4000;

/** The actions that run in a Chromium of their own, on the hotel's Wi-Fi. */
const WIFI_ACTIONS: readonly string[] = ["erik-signs-in-on-wifi"];

/** Runs one action in a fresh context (no session outlives a run), within RUN_BUDGET_MS. */
export async function runAction(browser: Browser, run: VictimRun, trace: Tracer, ports: Ports, budgetMs = RUN_BUDGET_MS): Promise<VictimResult> {
  const { who, target } = VICTIM_ACTIONS[run.action];
  const base = modeBase(ports[target], run.variant, run.mode);
  const event = (kind: TraceKind, detail: string) => trace({ variant: run.variant, mode: run.mode, kind, detail: oneLine(detail) });
  const log: string[] = [];
  // The Wi-Fi run's own browser: launched inside the budget, and always disposed (even after a timeout).
  let wifi: Promise<Awaited<ReturnType<typeof launchWifiBrowser>>> | undefined;
  let context: BrowserContext | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    const budget = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new RunError(`ran out of time after ${budgetMs / 1000} s`)), budgetMs);
    });
    const work = async () => {
      let b = browser;
      if (WIFI_ACTIONS.includes(run.action)) {
        wifi = fetchCa().then((ca) => launchWifiBrowser(ca));
        b = (await wifi).browser;
      }
      const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      context = ctx;
      ctx.setDefaultTimeout(budgetMs);
      const page = await ctx.newPage();
      page.on("response", (res) => {
        const req = res.request();
        let port = "";
        try {
          port = new URL(res.url()).port;
        } catch {
          return;
        }
        if (req.resourceType() === "document" || port === String(ports.collector)) {
          event("browser", `${who}'s browser: ${req.method()} ${res.url()} → ${res.status()}`);
        }
      });
      page.on("console", (msg) => {
        if (msg.type() === "error" && /Content Security Policy/i.test(msg.text())) event("note", `blocked by CSP: ${msg.text()}`);
      });
      await steps(page, run, base, ports, log);
    };
    const working = work();
    working.catch(() => {}); // a run that timed out may still fail later; the race has answered already
    await Promise.race([working, budget]);
    return { ok: true, log };
  } catch (err) {
    // Playwright's messages can quote the page: one short line, shown as text by the presenter.
    const reason = err instanceof RunError ? err.message : oneLine(err instanceof Error ? (err.message.split("\n")[0] ?? "") : String(err)).slice(0, 200);
    log.push(`failed: ${reason}`);
    return { ok: false, log };
  } finally {
    clearTimeout(timer);
    // Bounded: a hang in the cleanup must not hold the run lock past the budget (it carries on in the background).
    const cleanup = (async () => {
      await (context as BrowserContext | undefined)?.close().catch(() => {});
      if (wifi) await (await wifi.catch(() => undefined))?.dispose().catch(() => {});
    })();
    let giveUp: NodeJS.Timeout | undefined;
    await Promise.race([cleanup, new Promise<void>((resolve) => (giveUp = setTimeout(resolve, CLEANUP_MS)))]);
    clearTimeout(giveUp);
  }
}
