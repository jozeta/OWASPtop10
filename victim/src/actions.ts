// What the victim bot does: sign in as a seeded Nordvik user and do one thing a lesson asks for,
// in a fresh browser context, then close it. The pages it visits run attacker-written JavaScript.
import type { Browser, Page } from "playwright";
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode, TraceKind } from "../../packages/trace/src/types.ts";
import type { Tracer } from "../../packages/trace/src/client.ts";
import { isVictimAction, parseVictimCommand, VICTIM_ACTIONS, VictimCommandError } from "../../packages/trace/src/victim.ts";
import type { VictimResult, VictimRun } from "../../packages/trace/src/victim.ts";

/** The shop's seeded users (targets/shop/db/init.sql). Fake demo credentials. */
export const IDENTITIES: Record<string, { user: string; password: string }> = {
  admin: { user: "admin", password: "nordvik-admin-demo-only" }, // secret-scan:allow
  "erik.lund": { user: "erik.lund", password: "lingonberry-2021" }, // secret-scan:allow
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
  collector: number;
}

export class RunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunError";
  }
}

/** The shop's mode base on the bot's loopback forwarder: the same URL the presenter's browser uses. */
export const modeBase = (shopPort: number, variant: string, mode: Mode): string => `http://127.0.0.1:${shopPort}/v/${variant}/${mode}/`;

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

/** Where the shop sends each identity after a good sign-in (storefront.ts): a failed one stays on login. */
export const LANDING: Record<string, string> = { admin: "admin", "erik.lund": "account" };

/** Whether `url` is the page `path` names under `base` (any query). */
export function landedOn(base: string, url: string, path: string): boolean {
  try {
    return new URL(url).pathname === new URL(path, base).pathname;
  } catch {
    return false;
  }
}

/** Who signs in, as the bot's failure messages name them. */
const WHO_NAMES: Record<string, string> = { admin: "the admin", "erik.lund": "Erik" };

const VARIANT = /^[a-z0-9-]{1,64}$/;

/** Checks a POST /run body: a known action (with the path its pattern allows), a variant id and a mode. */
export function parseRun(body: unknown): VictimRun {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new RunError("the run must be a JSON object");
  const { action, path, variant, mode } = body as Record<string, unknown>;
  if (typeof action !== "string" || !isVictimAction(action)) throw new RunError("unknown action");
  if (path !== undefined && typeof path !== "string") throw new RunError("the path must be text");
  if (typeof variant !== "string" || !VARIANT.test(variant)) throw new RunError("bad variant");
  if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) throw new RunError("bad mode");
  try {
    const command = parseVictimCommand(path === undefined ? action : `${action} ${path}`);
    return { ...command, variant, mode: mode as Mode };
  } catch (err) {
    if (err instanceof VictimCommandError) throw new RunError(err.message);
    throw err;
  }
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MAX_DETAIL);
const finalPath = (page: Page) => new URL(page.url()).pathname;

/** Signs in on the login form `page` shows and waits for the page that follows. */
async function signIn(page: Page, who: string, typed: boolean): Promise<void> {
  const id = IDENTITIES[who]!;
  const loaded = page.waitForEvent("load");
  loaded.catch(() => {}); // awaited below; this only keeps a failed step from leaving it unhandled
  if (typed) {
    // Real key presses (fill() fires no keydown), as a person types: a keylogger sees them.
    const user = page.locator("[name=customer]");
    await user.click();
    await user.pressSequentially(id.user, { delay: TYPING_DELAY_MS });
    await user.press("Tab");
    await page.keyboard.type(id.password, { delay: TYPING_DELAY_MS });
    await page.keyboard.press("Enter");
  } else {
    await page.fill("[name=customer]", id.user);
    await page.fill("[name=secret]", id.password);
    await page.press("[name=secret]", "Enter");
  }
  await loaded;
}

/** Logs where the sign-in landed, and fails the run unless that is `who`'s own page (CR1). */
function checkSignedIn(page: Page, who: string, base: string, log: string[]): void {
  log.push(`signed in → ${finalPath(page)}`);
  if (!landedOn(base, page.url(), LANDING[who]!)) throw new RunError(`${WHO_NAMES[who]}'s sign-in failed — reset the shop`);
}

async function steps(page: Page, run: VictimRun, base: string, log: string[]): Promise<void> {
  const who = VICTIM_ACTIONS[run.action].who;
  if (run.action === "admin-reads-support") {
    await page.goto(new URL("login", base).href);
    await signIn(page, who, false);
    checkSignedIn(page, who, base, log);
    const res = await page.goto(new URL("admin/support", base).href);
    log.push(`opened admin/support → ${res?.status() ?? "no answer"}`);
    if (landedOn(base, page.url(), "login")) throw new RunError("the admin's session didn't reach the support inbox — reset the shop");
    // Only the timeout is swallowed (Playwright's TimeoutError): a closed page still fails the run.
    await page.waitForLoadState("networkidle", { timeout: IDLE_CAP_MS }).catch((err: unknown) => {
      if (!(err instanceof Error && err.name === "TimeoutError")) throw err;
    });
    await page.waitForTimeout(SETTLE_MS);
    return;
  }
  // erik-follows-link: the link must stay on the mode's login page.
  const url = linkUrl(base, run.path ?? "");
  if (url === null) throw new RunError("the link leaves the mode's login page");
  await page.goto(url);
  await signIn(page, who, true);
  checkSignedIn(page, who, base, log);
  await page.waitForTimeout(SETTLE_MS);
}

/** Runs one action in a fresh context (no session outlives a run), within RUN_BUDGET_MS. */
export async function runAction(browser: Browser, run: VictimRun, trace: Tracer, ports: Ports): Promise<VictimResult> {
  const who = VICTIM_ACTIONS[run.action].who;
  const base = modeBase(ports.shop, run.variant, run.mode);
  const event = (kind: TraceKind, detail: string) => trace({ variant: run.variant, mode: run.mode, kind, detail: oneLine(detail) });
  const log: string[] = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  let timer: NodeJS.Timeout | undefined;
  try {
    context.setDefaultTimeout(RUN_BUDGET_MS);
    const page = await context.newPage();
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
    const budget = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new RunError(`ran out of time after ${RUN_BUDGET_MS / 1000} s`)), RUN_BUDGET_MS);
    });
    await Promise.race([steps(page, run, base, log), budget]);
    return { ok: true, log };
  } catch (err) {
    // Playwright's messages can quote the page: one short line, shown as text by the presenter.
    const reason = err instanceof RunError ? err.message : oneLine(err instanceof Error ? (err.message.split("\n")[0] ?? "") : String(err)).slice(0, 200);
    log.push(`failed: ${reason}`);
    return { ok: false, log };
  } finally {
    clearTimeout(timer);
    await context.close().catch(() => {});
  }
}
