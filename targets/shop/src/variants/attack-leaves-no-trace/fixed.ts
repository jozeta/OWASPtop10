// Fixed: every search is logged with its input, its row count and its source, and the outcome is checked rather than
// the input: a database error, or a row that isn't a product, raises an alert however the payload is spelled.
import type { SearchWatch } from "./search.ts";

export const watch: SearchWatch = ({ q, from, rows, error, products }, log) => {
  log.info("search", `q="${q}" rows=${rows === "error" ? "error" : rows.length} from ${from}`);
  if (rows === "error") {
    log.alert("Search failed with a database error", [`q="${q}"`, `from ${from}`, ...(error ? [error.slice(0, 120)] : [])].join(" · "));
  } else if (rows.some((r) => !products.has(String(r.name)))) {
    log.alert("Search returned rows that aren't products", `${rows.length} rows · q="${q}" · from ${from}`);
  }
};
