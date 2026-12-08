// Fixed: every search is logged, the trusted fields (source, row count) first and the input last, quoted and cut, so
// the input can't hide or push out who asked. The outcome is checked rather than the input: a database error, a row
// that isn't one of the shop's products, or a product the search text can't match raises an alert.
import { createHash } from "node:crypto";
import { likeMatches, productKey } from "./search.ts";
import type { SearchWatch } from "./search.ts";

/** At most this much of the search text goes into a line or an alert. */
const Q_MAX = 200;

/** The input, quoted and cut; a cut one says how much is missing and carries a hash of all of it, so it can be matched. */
const quotedInput = (q: string): string =>
  q.length <= Q_MAX ? `q=${JSON.stringify(q)}` : `q=${JSON.stringify(q.slice(0, Q_MAX))} (+${q.length - Q_MAX} chars, sha256:${createHash("sha256").update(q).digest("hex").slice(0, 8)})`;

export const watch: SearchWatch = ({ q, from, rows, error, products }, log) => {
  const input = quotedInput(q);
  log.info("search", `from=${from} rows=${rows === "error" ? "error" : rows.length} ${input}`);
  if (rows === "error") {
    log.alert("Search failed with a database error", `from=${from} error=${JSON.stringify((error ?? "").slice(0, 120))} ${input}`);
    return;
  }
  const strangers = rows.filter((r) => !products.has(productKey(r))).length;
  if (strangers > 0) log.alert("Search returned rows that aren't products", `from=${from} rows=${rows.length} unknown=${strangers} ${input}`);
  else if (rows.some((r) => !likeMatches(String(r.name), q))) log.alert("Search returned products its text doesn't match", `from=${from} rows=${rows.length} ${input}`);
};
