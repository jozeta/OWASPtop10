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
  /** The shop's product names, read once at start: a row whose name is not one of them is not a product. */
  products: ReadonlySet<string>;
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

/** The product names, read once (again after a failure, so a database that answers late is read when it does). */
function productNames(db: Pool): () => Promise<ReadonlySet<string>> {
  let names: Promise<ReadonlySet<string>> | undefined;
  return () => {
    names ??= db.query("SELECT name FROM products").then(
      ([rows]) => new Set((rows as Array<{ name: string }>).map((r) => r.name)),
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
    const products = productNames(deps.db);
    const search: Search = async (db, q, d, req) => {
      const recorded = recordErrors(db);
      const rows = await unionSearch(recorded.db, q, d);
      const error = recorded.error();
      watch({ q, from: sourceOf(req?.socket.remoteAddress), rows, products: await products(), ...(error === undefined ? {} : { error }) }, log);
      return rows;
    };
    const router = Router();
    router.get("/ops/logs", opsLogRoute(deps.variant, deps.mode, presenterOrigin));
    router.use(searchRouter(deps, search));
    return router;
  };
}
