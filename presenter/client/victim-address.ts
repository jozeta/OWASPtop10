// The Victim pane's address bar. The frame is cross-origin, so the page can't read where it went;
// Nordvik pages say so themselves (targets/shop/src/public/frame.js): they post a
// `nordvik:location` message when they load, and again when this page asks with `nordvik:where`.
// The message is untrusted: it must come from the victim frame, from the target's origin, and name
// an address in the frame's current mode (so a late report from before a mode switch can't win).
// It is shown with textContent only.

import { ATTACKER_PAGE, isAttackerPage } from "../../packages/trace/src/attacker-pages.ts";

export const MAX_ADDRESS = 2048;
/** How long a loaded page has to report its address before the bar shows only the host. */
const REPORT_MS = 800;
/** The same before the first load event, which may already have happened or still be coming. */
const INITIAL_REPORT_MS = 4000;

/** `<origin>/v/<variant>/<mode>/` of a victim URL, or null if the URL isn't one on that origin. */
export function modePrefix(src: string, origin: string): string | null {
  if (!src.startsWith(`${origin}/`)) return null;
  const m = /^\/v\/[^/]+\/[^/]+\//.exec(src.slice(origin.length));
  return m ? origin + m[0] : null;
}

/** The href of a well-formed `nordvik:location` message (a string, not too long, no control characters), else null. */
function locationHref(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, href } = data as { type?: unknown; href?: unknown };
  if (type !== "nordvik:location" || typeof href !== "string") return null;
  if (href.length > MAX_ADDRESS) return null;
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(href)) return null;
  return href;
}

/** The address a message names, or null if it is anything but a valid location under `prefix`. */
export function acceptLocation(data: unknown, prefix: string): string | null {
  const href = locationHref(data);
  return href !== null && href.startsWith(prefix) ? href : null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * The address an attacker page's message names (A01: the collector's `/csrf/<page>/<mode>` and
 * `/phish/<page>/<mode>`; D2: its out-of-band callbacks `/loot/oob/<mode>`), or null unless it is one of
 * those pages in the current `mode` (a lowercase word). Never the collector's Loot page (`/`) or log.
 */
export function acceptAttackerLocation(data: unknown, attackerOrigin: string, mode: string): string | null {
  const href = locationHref(data);
  if (href === null || attackerOrigin === "" || !/^[a-z]{1,20}$/.test(mode)) return null;
  const page = new RegExp(`^${escapeRegExp(attackerOrigin)}/(${ATTACKER_PAGE})/${mode}(?:[?#].*)?$`).exec(href);
  // A listed page only, not any name of an attacker kind (`loot/` holds just `loot/oob`).
  return page && isAttackerPage(page[1]!) ? href : null;
}

/**
 * What the bar shows when a loaded page doesn't report: only a host, `<host>/…`. The host is that of
 * the last address a page reported since the frame's src last changed (a redirect may have left the
 * src's host: the sign-in's `next` to the collector, the look-alike's 303 back to the portal); before
 * any report, the src's (the collector's for an attacker page, the mail's for a mailbox, else the target's).
 */
export function fallbackAddress(lastReported: string | null, src: string, origin: string, attackerOrigin?: string, mailOrigin?: string): string {
  if (lastReported !== null) {
    try {
      return `${new URL(lastReported).origin}/…`;
    } catch {
      // An accepted address always parses; if not, fall through to the src's host.
    }
  }
  if (mailOrigin && src.startsWith(`${mailOrigin}/`)) return `${mailOrigin}/…`;
  return `${attackerOrigin && src.startsWith(`${attackerOrigin}/`) ? attackerOrigin : origin}/…`;
}

export interface FrameContext {
  /** The target's origin (the frame's data-origin). */
  origin: string;
  /** The collector's origin (the frame's data-attacker-origin), if the page has one. */
  attackerOrigin?: string | undefined;
  /** Fjordpost Mail's origin (the frame's data-mail-origin), if the page has one. */
  mailOrigin?: string | undefined;
  /** The frame's current src. */
  src: string;
  /** The lesson's variant (the frame's data-variant). */
  variant: string;
  /** The presenter's current mode. */
  mode: string;
}

/**
 * The address a message from the Victim frame names, by the rules of the origin it came from: the
 * target's pages under the frame's mode prefix, the collector's attacker pages in the current mode.
 * Fjordpost Mail's pages (a victim-mail fence opened the mailbox) count from the mail origin, for any
 * path on it: the mail app is not per mode, and its pages are the customers' own mailboxes, never the
 * lesson's state. Any other origin, or a page that names an address of another one, is refused. A frame sent to an
 * attacker page may land back on the target (a decoy's form posts there, the phishing form redirects
 * there): the target's reports then count under the lesson's own `/v/<variant>/<mode>/`.
 */
export function acceptMessage(eventOrigin: string, data: unknown, ctx: FrameContext): string | null {
  if (eventOrigin === ctx.origin) {
    let prefix = modePrefix(ctx.src, ctx.origin);
    if (prefix === null && ctx.attackerOrigin && ctx.src.startsWith(`${ctx.attackerOrigin}/`) && /^[a-z0-9-]+$/.test(ctx.variant) && /^[a-z]+$/.test(ctx.mode)) {
      prefix = `${ctx.origin}/v/${ctx.variant}/${ctx.mode}/`;
    }
    return prefix ? acceptLocation(data, prefix) : null;
  }
  if (ctx.attackerOrigin && eventOrigin === ctx.attackerOrigin) return acceptAttackerLocation(data, ctx.attackerOrigin, ctx.mode);
  if (ctx.mailOrigin && eventOrigin === ctx.mailOrigin) return acceptLocation(data, `${ctx.mailOrigin}/`);
  return null;
}

let currentOrigin: string | null = null;

/**
 * The origin of the page the Victim frame shows now: the origin of the last accepted
 * `nordvik:location` (the target's or the collector's), or null before any, and again from the moment
 * the frame's src changes until the new page reports. victim-fill.ts posts only to this origin.
 */
export function frameOrigin(): string | null {
  return currentOrigin;
}

export function initVictimAddress(): void {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  const bar = document.querySelector<HTMLElement>("[data-victim-address]");
  const origin = frame?.dataset["origin"];
  const attackerOrigin = frame?.dataset["attackerOrigin"];
  const mailOrigin = frame?.dataset["mailOrigin"];
  if (!frame || !bar || !origin) return;
  const currentMode = () => document.querySelector<HTMLElement>(".victim-panel[data-current-mode]")?.dataset["currentMode"] ?? "";

  let reported = false;
  /** The last address a page in the frame reported since its src changed (fallbackAddress). */
  let lastReported: string | null = null;
  let timer = 0;
  const fallback = () => fallbackAddress(lastReported, frame.src, origin, attackerOrigin, mailOrigin);
  // A new src (the mode switch, a reset) shows the page being loaded until it reports in.
  const showSrc = () => {
    lastReported = null;
    currentOrigin = null;
    bar.textContent = frame.src;
  };
  new MutationObserver(showSrc).observe(frame, { attributes: true, attributeFilter: ["src"] });

  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) return;
    const href = acceptMessage(e.origin, e.data, { origin, attackerOrigin, mailOrigin, src: frame.src, variant: frame.dataset["variant"] ?? "", mode: currentMode() });
    if (!href) return;
    bar.textContent = href;
    lastReported = href;
    currentOrigin = e.origin;
    reported = true;
  });

  // Ask after every load: the page's own report may have come before this listener existed. A page
  // that never answers (an error page from the gateway) leaves only the host, not a stale address.
  // The frame may be on the target, an attacker page or a mailbox: ask each (a message for an origin
  // the frame isn't on is dropped by the browser).
  const ask = () => {
    frame.contentWindow?.postMessage({ type: "nordvik:where" }, origin);
    if (attackerOrigin) frame.contentWindow?.postMessage({ type: "nordvik:where" }, attackerOrigin);
    if (mailOrigin) frame.contentWindow?.postMessage({ type: "nordvik:where" }, mailOrigin);
  };
  frame.addEventListener("load", () => {
    reported = false;
    currentOrigin = null;
    ask();
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!reported) bar.textContent = fallback();
    }, REPORT_MS);
  });
  // The frame may already have loaded (and reported) before this listener existed, so ask now. If
  // nothing answers within a longer wait (a gateway error page that loaded early), show only the
  // host; a slow first load starts its own timer on "load" and replaces this one.
  ask();
  timer = window.setTimeout(() => {
    if (!reported) bar.textContent = fallback();
  }, INITIAL_REPORT_MS);
}
