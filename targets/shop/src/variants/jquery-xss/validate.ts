// The review allowlist (A06 jquery-xss), the same in every mode. Ordinary, safe code: a real HTML parser (parse5,
// the WHATWG algorithm browsers use) reads the review, and every node must be text or an allowed element with
// allowed attributes. A review that passes is stored unchanged. The lesson's point is that this check is right: what
// breaks it is the jQuery that later inserts the stored text.
import { parseFragment } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";

export const MAX_REVIEW = 2000;
export const REVIEW_REFUSED = "Reviews may use bold, italics and pictures only.";

/** The elements a review may use, and the attributes each may carry. */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  b: [],
  i: [],
  em: [],
  strong: [],
  p: [],
  br: [],
  img: ["alt", "title", "src"],
};
/** A picture must be one of the shop's own files. */
const OWN_SRC = /^\/static\/[\w./-]+$/;

type Node = DefaultTreeAdapterTypes.ChildNode;

function allowed(node: Node): boolean {
  if (node.nodeName === "#text") return true;
  if (!("tagName" in node) || node.namespaceURI !== "http://www.w3.org/1999/xhtml") return false;
  const attrs = ALLOWED[node.tagName];
  if (!attrs || !Object.hasOwn(ALLOWED, node.tagName)) return false;
  for (const a of node.attrs) {
    if (a.namespace !== undefined || !attrs.includes(a.name)) return false;
    if (a.name === "src" && (!OWN_SRC.test(a.value) || a.value.includes(".."))) return false;
  }
  return node.childNodes.every(allowed);
}

export function validateReview(html: string): { ok: true } | { ok: false; reason: typeof REVIEW_REFUSED } {
  if (html.length > MAX_REVIEW) return { ok: false, reason: REVIEW_REFUSED };
  return parseFragment(html).childNodes.every(allowed) ? { ok: true } : { ok: false, reason: REVIEW_REFUSED };
}
