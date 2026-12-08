// Nordvik's log store (A09 logs-deleted-after-rce, R12): the off-box copy of the intranet's Network check log. The
// intranet ships every line here before it runs the check (Fixed mode), and IT's viewer reads it back. It only takes
// appends: no route deletes or replaces a line, so a command that runs on the intranet can erase the local file but
// not what was shipped. Ordinary, safe code.
//  - POST /lines/<variant>/<mode>: JSON `{ line, seq }`, `line` at most LINE_MAX bytes with no control character (the
//    intranet escapes them), `seq` the intranet's local line count after it wrote the line. 201.
//  - GET /lines/<variant>/<mode>: `{ lines, last, alerts }`, the last READ_LINES lines oldest first, the last `seq` and
//    the stored alerts.
//  - Both from the listed clients only (the intranet's oplog address), else 403; only the lesson's three scopes, else
//    404; any other method 405.
// P-F10: the local count only grows while the local file is intact, so a shipped `seq` that is not above the last one
// means the file lost lines (deleted, or cut) and the store keeps an alert for it. The local file is trimmed to its last
// LOCAL_MAX_LINES lines, so at that size an equal count is expected and not a loss.
import express from "express";
import type { Request, Response, Router } from "express";

export const LOGSTORE_SCOPES: readonly string[] = ["logs-deleted-after-rce/vulnerable", "logs-deleted-after-rce/naive", "logs-deleted-after-rce/fixed"];
/** A line's bound in UTF-8 bytes, the same as the intranet's own (NORDVIK_OPS_LINE_MAX). */
export const LINE_MAX = 2048;
/** Lines kept per scope (the oldest dropped). */
export const MAX_LINES = 500;
/** Alerts kept per scope (the oldest dropped). */
export const MAX_ALERTS = 50;
/** Lines a read returns, the newest ones. */
export const READ_LINES = 200;
/** The intranet's local file keeps its last 500 lines (NORDVIK_OPS_MAX_LINES): at that size its count can't grow. */
export const LOCAL_MAX_LINES = 500;
export const LOST_TITLE = "The local log lost lines";

export interface StoredAlert {
  time: string;
  title: string;
  detail: string;
}
interface Scope {
  lines: string[];
  last: number;
  alerts: StoredAlert[];
}

/** C0 and C1 controls, DEL, U+2028 and U+2029: a stored line never holds a line break of any kind. */
// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

const plain = (res: Response, status: number, text: string): void => {
  res.status(status).type("text").send(text);
};

export function createLogstore(opts: { clients: ReadonlySet<string>; now?: () => Date }): { router: Router; reset(): void; size(scope: string): number } {
  const now = opts.now ?? (() => new Date());
  const scopes = new Map<string, Scope>();
  const scopeOf = (name: string): Scope => {
    let s = scopes.get(name);
    if (!s) {
      s = { lines: [], last: 0, alerts: [] };
      scopes.set(name, s);
    }
    return s;
  };

  const router = express.Router({ caseSensitive: true, strict: true });
  // The client first (403), then the scope (404), then the method (405).
  router.use("/lines", (req: Request, res: Response, next) => {
    const from = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    if (!opts.clients.has(from)) return plain(res, 403, "Forbidden");
    next();
  });
  const scoped = (req: Request, res: Response): string | null => {
    const name = `${String(req.params["variant"])}/${String(req.params["mode"])}`;
    if (!LOGSTORE_SCOPES.includes(name)) {
      plain(res, 404, "Not found");
      return null;
    }
    return name;
  };

  router.post("/lines/:variant/:mode", express.json({ limit: "8kb", type: "application/json", strict: false }), (req: Request, res: Response) => {
    const name = scoped(req, res);
    if (name === null) return;
    const body = req.body as unknown;
    if (typeof body !== "object" || body === null || Array.isArray(body)) return plain(res, 400, "Bad request");
    const { line, seq } = body as { line?: unknown; seq?: unknown };
    if (typeof line !== "string" || line === "" || CONTROL.test(line)) return plain(res, 400, "Bad request");
    if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1 || seq > 1_000_000) return plain(res, 400, "Bad request");
    if (Buffer.byteLength(line, "utf8") > LINE_MAX) return plain(res, 413, "Line too long");
    const s = scopeOf(name);
    if (s.lines.length > 0 && (seq < s.last || (seq === s.last && seq < LOCAL_MAX_LINES))) {
      s.alerts.push({ time: now().toISOString().slice(11, 19), title: LOST_TITLE, detail: `intranet: ${seq} lines on the server, ${s.last} shipped` });
      if (s.alerts.length > MAX_ALERTS) s.alerts.splice(0, s.alerts.length - MAX_ALERTS);
    }
    s.lines.push(line);
    if (s.lines.length > MAX_LINES) s.lines.splice(0, s.lines.length - MAX_LINES);
    s.last = seq;
    plain(res, 201, "stored");
  });

  router.get("/lines/:variant/:mode", (req: Request, res: Response) => {
    const name = scoped(req, res);
    if (name === null) return;
    const s = scopes.get(name);
    res.json({ lines: s ? s.lines.slice(-READ_LINES) : [], last: s?.last ?? 0, alerts: s ? [...s.alerts] : [] });
  });

  router.all("/lines/:variant/:mode", (req: Request, res: Response) => {
    if (scoped(req, res) === null) return;
    res.setHeader("Allow", "GET, POST");
    plain(res, 405, "Method not allowed");
  });

  return {
    router,
    reset() {
      scopes.clear();
    },
    size(name: string) {
      return scopes.get(name)?.lines.length ?? 0;
    },
  };
}
