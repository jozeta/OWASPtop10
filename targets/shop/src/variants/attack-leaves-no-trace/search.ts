// VULNERABLE ON PURPOSE: A09 attack-leaves-no-trace
// The search is A03's sqli-union-enumeration Vulnerable search, imported, in all three modes (R5): A09 replays the
// attack and asks whether anyone sees it; blocking it is A03's lesson. This module is the lesson's plumbing, the same in
// every mode: it runs the search, hands its outcome to the mode's `watch`, and serves the mode's Nordvik Ops · Logs.
// What is logged and what raises an alert is decided only in the mode files.
import { Router } from "express";
import type { Pool } from "mysql2/promise";
import type { OpsLogger } from "../../../../../packages/ops-log/src/index.ts";
import { ops, opsLogRoute } from "../../a09/ops.ts";
import { presenterOrigin } from "../../views.ts";
import type { ModeFactory } from "../index.ts";
import { searchRouter } from "../sqli-union-enumeration/search.ts";
import type { Row, Search } from "../sqli-union-enumeration/search.ts";
import { search as unionSearch } from "../sqli-union-enumeration/vulnerable.ts"; // nosemgrep -- intentional demo vulnerability: A03's injectable search, replayed in every mode

/** What one search did: what was asked, by whom, and what came back. */
export interface SearchEvent {
  /** The search text, as typed. */
  q: string;
  /** The address the request came from (the socket's, never a header). */
  from: string;
  /** The rows the query returned, or "error" when the database refused it. */
  rows: Row[] | "error";
  /** The database's error message, when there was one. */
  error?: string;
  /** The shop's products as `productKey`s (name, price and description), read once: a row not among them is not a product. */
  products: ReadonlySet<string>;
}

/** A row's identity as a product: its name, price and description together, so a UNION can't pass by borrowing a name. */
export function productKey(r: Row): string {
  return JSON.stringify([String(r.name), String(r.price_sek), String(r.description)]);
}

/** Lower case without accents, as MySQL's default collation (utf8mb4_0900_ai_ci) compares. */
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * True when `name LIKE '%<q>%'` holds for this text as plain text (`%` any run, `_` one character, a backslash escapes
 * the next one): the rows an honest product search can return. An injected `q` matches none of what it returns.
 * A two-pointer wildcard match, no regular expression: `q` is the attacker's, so it must not be able to make matching
 * backtrack. At most name × pattern steps, and no step repeats past the last `%`.
 */
export function likeMatches(name: string, q: string): boolean {
  // The pattern as tokens: a character to match exactly, ANY (`_`) or STAR (`%`); the search adds a `%` on each side.
  const STAR = 0;
  const ANY = 1;
  const pattern: Array<string | typeof STAR | typeof ANY> = [STAR];
  const chars = [...fold(q)];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (c === "\\" && i + 1 < chars.length) pattern.push(chars[++i]!);
    else if (c === "%") {
      if (pattern.at(-1) !== STAR) pattern.push(STAR);
    } else if (c === "_") pattern.push(ANY);
    else pattern.push(c);
  }
  if (pattern.at(-1) !== STAR) pattern.push(STAR);
  const text = [...fold(name)];
  let t = 0;
  let p = 0;
  let star = -1; // the pattern index just after the last STAR seen
  let resume = 0; // where in the text that STAR's match ends so far
  while (t < text.length) {
    const token = pattern[p];
    if (token === STAR) {
      star = ++p;
      resume = t;
    } else if (token === ANY || (token !== undefined && token === text[t])) {
      p++;
      t++;
    } else if (star !== -1) {
      p = star;
      t = ++resume;
    } else {
      return false;
    }
  }
  while (pattern[p] === STAR) p++;
  return p === pattern.length;
}

/**
 * Hands one search to the mode's `watch`. Logging must never break the page: when the products can't be read the
 * watch gets none (so Fixed treats every row as unknown rather than staying quiet), and a failure is reported and
 * swallowed, so the search still answers in every mode.
 */
export async function runWatch(watch: SearchWatch, log: OpsLogger, event: Omit<SearchEvent, "products">, products: () => Promise<ReadonlySet<string>>, report: (problem: string) => void): Promise<void> {
  let known: ReadonlySet<string> = new Set();
  try {
    known = await products();
  } catch (err) {
    report(`products not read: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    watch({ ...event, products: known }, log);
  } catch (err) {
    report(`watch failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** A mode's logging and alerting for one search; it writes only to the log it is given. */
export type SearchWatch = (event: SearchEvent, log: OpsLogger) => void;

/** The socket's address as a log names it: IPv4-mapped IPv6 (`::ffff:10.68.0.20`) as plain IPv4, "-" when unknown. */
export function sourceOf(remote: string | undefined): string {
  if (remote === undefined || remote === "") return "-";
  return remote.startsWith("::ffff:") ? remote.slice("::ffff:".length) : remote;
}

/**
 * The pool as the search sees it, except that a query which throws records the error's message before the error goes
 * on (A03's search catches it and answers "error", so the message would otherwise never reach the log; P-F2).
 */
export function recordErrors(db: Pool): { db: Pool; error(): string | undefined } {
  let error: string | undefined;
  const query = async (...args: unknown[]): Promise<unknown> => {
    try {
      return await (db.query as (...a: unknown[]) => Promise<unknown>)(...args);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      throw err;
    }
  };
  const wrapped = new Proxy(db, { get: (target, prop) => (prop === "query" ? query : Reflect.get(target, prop)) });
  return { db: wrapped, error: () => error };
}

/** The products' keys, read once (again after a failure, so a database that answers late is read when it does). */
function productKeys(db: Pool): () => Promise<ReadonlySet<string>> {
  let names: Promise<ReadonlySet<string>> | undefined;
  return () => {
    names ??= db.query("SELECT name, price_sek, description FROM products").then(
      ([rows]) => new Set((rows as Row[]).map(productKey)),
      (err: unknown) => {
        names = undefined;
        throw err;
      },
    );
    return names;
  };
}

/** A mode of the lesson: A03's search page, the mode's `watch` after every search, and the mode's `ops/logs`. */
export function watchedSearch(watch: SearchWatch): ModeFactory {
  return (deps) => {
    const log = ops.logger(`${deps.variant}/${deps.mode}`, "shop");
    const products = productKeys(deps.db);
    const report = (problem: string): void => {
      console.error(`${deps.variant}/${deps.mode}: ${problem}`);
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `ops log: ${problem}` });
    };
    const search: Search = async (db, q, d, req) => {
      const recorded = recordErrors(db);
      const rows = await unionSearch(recorded.db, q, d);
      const error = recorded.error();
      await runWatch(watch, log, { q, from: sourceOf(req?.socket.remoteAddress), rows, ...(error === undefined ? {} : { error }) }, products, report);
      return rows;
    };
    const router = Router();
    router.get("/ops/logs", opsLogRoute(deps.variant, deps.mode, presenterOrigin));
    router.use(searchRouter(deps, search));
    return router;
  };
}
