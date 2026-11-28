// VULNERABLE ON PURPOSE: A03 sqli-sqlmap
// "Fix" by blocking the tool: requests whose User-Agent says sqlmap are refused. The header is the
// client's to choose (`--random-agent`), and the query is still built from the URL.
import type { ModeFactory } from "../index.ts";
import { productsRouter } from "./products.ts";
import { byCategory } from "./vulnerable.ts";

export const naive: ModeFactory = (deps) => productsRouter(deps, byCategory, { gate: (req) => !/sqlmap/i.test(req.get("user-agent") ?? "") });
