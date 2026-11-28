// Fixed: encode first, then allow back exactly four tags (<b>, </b>, <i>, </i>) with no attributes.
// Nothing the writer sends can become any other element or attribute, so there is nothing to
// bypass. For richer formatting use a maintained sanitizer (DOMPurify, sanitize-html) with an
// allowlist. A strict Content-Security-Policy backs it up.
import type { ModeFactory } from "../index.ts";
import { strictCsp } from "../../csp.ts";
import { Safe, escapeHtml, presenterOrigin } from "../../views.ts";
import { giftcardRouter } from "./giftcard.ts";

export const fixed: ModeFactory = (deps) =>
  giftcardRouter(deps, (note) => new Safe(escapeHtml(note).replace(/&lt;(\/?)(b|i)&gt;/g, "<$1$2>")), strictCsp(presenterOrigin));
