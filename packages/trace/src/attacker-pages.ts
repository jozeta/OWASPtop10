/**
 * The attacker's pages: the A01 CSRF decoys and the phishing look-alike, and the A07 session
 * fixation links (pages that only redirect), that attacker/collector.py serves at
 * `/<kind>/<page>/<mode>`. Every check of an attacker page uses these: the lesson parser
 * (attacker-web fences, the victim bot's `erik-opens-attacker-page`), the presenter's client (Open in
 * Victim, the address bar) and the victim bot. The collector's own PAGES and PAGE_ROUTE must say the
 * same (test/unit/attacker-pages.test.ts compares them).
 */

/** A page's name, as every pattern spells it. */
export const PAGE_NAME = "[a-z0-9-]{1,40}";

/** `<kind>/<page>`, as a regular expression source (no anchors). */
export const ATTACKER_PAGE = `(?:csrf|phish)/${PAGE_NAME}`;

/** Every page the collector serves, as `<kind>/<page>`. */
export const ATTACKER_PAGES = [
  "csrf/einvoice",
  "csrf/einvoice-quiet",
  "csrf/refund",
  "csrf/refund-json",
  "csrf/sharing",
  "csrf/sharing-notoken",
  "phish/portal",
  "phish/portal-sid",
  "phish/portal-sid-issued",
  "phish/sso",
  "phish/sso-issued",
] as const;

export type AttackerPage = (typeof ATTACKER_PAGES)[number];

/** Whether `text` is exactly one of the collector's pages. */
export function isAttackerPage(text: string): text is AttackerPage {
  return (ATTACKER_PAGES as readonly string[]).includes(text);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * A pattern that matches exactly the collector's pages whose name starts with `prefix`, anchored:
 * `pagesMatching("phish/sso")` takes `phish/sso` and `phish/sso-issued`, and nothing else.
 */
export function pagesMatching(prefix: string): RegExp {
  const pages = ATTACKER_PAGES.filter((p) => p.startsWith(prefix));
  if (pages.length === 0) throw new Error(`no attacker page starts with ${prefix}`);
  return new RegExp(`^(?:${pages.map(escapeRegExp).join("|")})$`);
}

/** A pattern that matches exactly the collector's pages of one kind (`csrf`), anchored. */
export function pagesOfKind(kind: "csrf" | "phish"): RegExp {
  return pagesMatching(`${kind}/`);
}
