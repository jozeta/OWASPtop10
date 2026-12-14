/**
 * The attacker's pages: the A01 CSRF decoys and the phishing look-alike, the LLM lab's look-alike
 * refund page (LLM01 review-summary-injection), the A05 prize game (clickjacking, with its build views) and refund check (CORS), the A07 session
 * fixation links (pages that only redirect), and the out-of-band callbacks of one mode
 * (`loot/oob`, D2: a view the collector draws from its log), that attacker/collector.py serves at
 * `/<kind>/<page>/<mode>`. Every check of an attacker page uses these: the lesson parser
 * (attacker-web fences, the victim bot's `erik-opens-attacker-page`), the presenter's client (Open in
 * Victim, the address bar) and the victim bot. The collector's own PAGES and PAGE_ROUTE must say the
 * same (test/unit/attacker-pages.test.ts compares them).
 */

/** A page's name, as every pattern spells it. */
export const PAGE_NAME = "[a-z0-9-]{1,40}";

/** `<kind>/<page>`, as a regular expression source (no anchors). */
export const ATTACKER_PAGE = `(?:csrf|phish|loot)/${PAGE_NAME}`;

/** Every page the collector serves, as `<kind>/<page>`. */
export const ATTACKER_PAGES = [
  "csrf/einvoice",
  "csrf/einvoice-quiet",
  "csrf/refund",
  "csrf/refund-json",
  "csrf/sharing",
  "csrf/sharing-notoken",
  "csrf/prize",
  "csrf/prize-reveal",
  "csrf/prize-overview",
  "csrf/prize-overview-reveal",
  "csrf/cors-account",
  "csrf/cors-account-simple",
  "phish/portal",
  "phish/refund",
  "phish/portal-sid",
  "phish/portal-sid-issued",
  "phish/sso",
  "phish/sso-issued",
  "phish/use-cookie-cleartext-login",
  "phish/use-cookie-ecb-prefs-cookie",
  "phish/use-cookie-jwt-alg-none",
  "phish/use-cookie-jwt-weak-secret",
  "phish/use-cookie-random-share-link",
  "phish/use-cookie-token-in-localstorage",
  "phish/use-cookie-nosqli-login-bypass",
  "phish/use-cookie-xss-cookie-theft",
  "phish/use-cookie-session-logout",
  "phish/use-cookie-mfa-code-brute-force",
  "phish/use-cookie-unsigned-cookie",
  "loot/oob",
] as const;

export type AttackerPage = (typeof ATTACKER_PAGES)[number];

/** Whether `text` is exactly one of the collector's pages. */
export function isAttackerPage(text: string): text is AttackerPage {
  return (ATTACKER_PAGES as readonly string[]).includes(text);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * A pattern that matches exactly the collector's pages in the family `prefix` names, anchored. A
 * family is the page itself plus every page whose name continues it after a `-`, or, for a prefix
 * ending in `/`, every page of that kind: `pagesMatching("phish/sso")` takes `phish/sso` and
 * `phish/sso-issued`, and `pagesMatching("phish/portal")` takes `phish/portal-sid*` as well. A
 * prefix that cuts a name in the middle (`phish/ss`) matches no family and throws.
 */
export function pagesMatching(prefix: string): RegExp {
  const inFamily = (p: string) =>
    prefix.endsWith("/") ? p.startsWith(prefix) : p === prefix || p.startsWith(`${prefix}-`);
  const pages = ATTACKER_PAGES.filter(inFamily);
  if (pages.length === 0) throw new Error(`no attacker page starts with ${prefix}`);
  return new RegExp(`^(?:${pages.map(escapeRegExp).join("|")})$`);
}

/** A pattern that matches exactly the collector's pages of one kind (`csrf`), anchored. */
export function pagesOfKind(kind: "csrf" | "phish" | "loot"): RegExp {
  return pagesMatching(`${kind}/`);
}
