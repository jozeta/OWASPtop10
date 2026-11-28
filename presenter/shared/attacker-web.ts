/**
 * The text of an `attacker-web` fence: one of the collector's attacker pages, `csrf/<page>` or
 * `phish/<page>` (attacker/collector.py serves them at `/<text>/<mode>`). The parser refuses any other
 * text, and the client checks it again before it builds a URL.
 */
export const ATTACKER_WEB = /^(csrf|phish)\/[a-z0-9-]{1,40}$/;
