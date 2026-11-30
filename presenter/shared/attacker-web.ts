import { ATTACKER_PAGE, isAttackerPage } from "../../packages/trace/src/attacker-pages.ts";
import { MODES } from "../../packages/trace/src/types.ts";

/**
 * Whether `text` may be an `attacker-web` fence: exactly one of the collector's attacker pages
 * (ATTACKER_PAGES: `csrf/<page>`, `phish/<page>` or `loot/oob`, served by attacker/collector.py at
 * `/<text>/<mode>`). The parser refuses any other text, and the client checks it again before it
 * builds a URL.
 */
export const isAttackerWeb = (text: string): boolean => isAttackerPage(text);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * `text` (a victim-link or victim-bot fence) with every attacker page right after the collector's
 * host, `<host>/<kind>/<page>/<mode>` (the open-redirect lesson's `next`), switched to `mode`: a link
 * written in one mode's part of the lesson opens the attacker page of the mode the presenter is in,
 * as attacker-web fences do. Nothing else in the text changes, and an unknown mode changes nothing.
 */
export function followMode(text: string, collectorHost: string, mode: string): string {
  if (collectorHost === "" || !(MODES as readonly string[]).includes(mode)) return text;
  const page = new RegExp(`(${escapeRegExp(collectorHost)}/(${ATTACKER_PAGE})/)(?:${MODES.join("|")})(?![A-Za-z0-9-])`, "g");
  // A listed page only, not any name of an attacker kind (`loot/` holds just `loot/oob`).
  return text.replace(page, (whole, head: string, name: string) => (isAttackerPage(name) ? head + mode : whole));
}
