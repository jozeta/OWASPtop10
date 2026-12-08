// Nordvik Ops · Logs, the store (A09 R3): Nordvik's operational log for the shop and the portal, one in-memory ring of
// lines and one of alerts per scope (`<variant>/<mode>`), in the target's own process, so a restart (Reset) empties it.
// Only the scopes it was made with exist; anything else throws, so nothing else grows. This is the one place where a
// line is formatted, escaped and bounded: a lesson's mode decides *what* it logs, never how a value is written.

/** A line is at most this many bytes (UTF-8), cut on a character boundary and ending in `…` when longer. */
export const LINE_MAX = 2048;
/** Lines kept per scope (oldest dropped). */
export const MAX_LINES = 500;
/** Alerts kept per scope (oldest dropped). */
export const MAX_ALERTS = 50;
/** Lines the viewer shows: the scope's last ones, oldest first. */
export const VIEW_LINES = 30;

export interface OpsAlert {
  /** `HH:MM:SS`, UTC. */
  time: string;
  title: string;
  detail: string;
}

/** What the viewer shows for one scope. `notice` is a line above the panels (the intranet's backup copy, Task 7). */
export interface OpsView {
  lines: string[];
  alerts: OpsAlert[];
  notice?: string;
}

/** A scope's writer, with the source (`shop`, `portal`) every line names. */
export interface OpsLogger {
  info(component: string, message: string): void;
  warn(component: string, message: string): void;
  alert(title: string, detail: string): void;
}

const SOURCE = /^[a-z][a-z0-9-]{0,19}$/;
const ELLIPSIS = "…";

/**
 * Control characters written as text: `\n` and `\r` as those two characters, every other C0 and C1 control, DEL,
 * U+2028 and U+2029 as `\uXXXX`. A logged value can then never end its line or start another.
 */
export function escapeControls(s: string): string {
  // eslint-disable-next-line no-control-regex -- escaping control characters is the point
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => {
    if (c === "\n") return "\\n";
    if (c === "\r") return "\\r";
    return `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}

/** `s` cut to at most LINE_MAX bytes of UTF-8 on a character boundary, ending in `…` when it was cut. */
export function boundLine(s: string): string {
  const bytes = Buffer.from(s, "utf8");
  if (bytes.length <= LINE_MAX) return bytes.toString("utf8");
  let end = LINE_MAX - Buffer.byteLength(ELLIPSIS);
  // Back off over continuation bytes (10xxxxxx), so the cut falls before a character's first byte.
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8") + ELLIPSIS;
}

const clean = (s: string): string => boundLine(escapeControls(s));

interface Scope {
  lines: string[];
  alerts: OpsAlert[];
}

/** Pushes `item`, dropping the oldest beyond `max`. */
function keep<T>(list: T[], item: T, max: number): void {
  list.push(item);
  if (list.length > max) list.splice(0, list.length - max);
}

export class OpsLog {
  readonly #scopes = new Map<string, Scope>();
  readonly #now: () => Date;

  constructor(scopes: readonly string[], options: { now?: () => Date } = {}) {
    for (const s of scopes) this.#scopes.set(s, { lines: [], alerts: [] });
    this.#now = options.now ?? (() => new Date());
  }

  #scope(scope: string): Scope {
    const s = this.#scopes.get(scope);
    if (s === undefined) throw new Error(`ops-log: unknown scope ${JSON.stringify(scope)}`);
    return s;
  }

  /** The writer for one scope. Throws for a scope this log was not made with, or a source that is not a short name. */
  logger(scope: string, source: string): OpsLogger {
    const s = this.#scope(scope);
    if (!SOURCE.test(source)) throw new Error(`ops-log: bad source ${JSON.stringify(source)}`);
    const line = (level: "INFO" | "WARN", component: string, message: string) => {
      // R3 and P-F20: <ISO-8601 UTC, seconds, Z> <LEVEL> <source>: <component>: <message>.
      const time = this.#now().toISOString().replace(/\.\d{3}Z$/, "Z");
      keep(s.lines, clean(`${time} ${level} ${source}: ${component}: ${message}`), MAX_LINES);
    };
    return {
      info: (component, message) => line("INFO", component, message),
      warn: (component, message) => line("WARN", component, message),
      alert: (title, detail) => keep(s.alerts, { time: this.#now().toISOString().slice(11, 19), title: clean(title), detail: clean(detail) }, MAX_ALERTS),
    };
  }

  /** What the viewer shows: the scope's last VIEW_LINES lines and its alerts, oldest first (copies). */
  view(scope: string): OpsView {
    const s = this.#scope(scope);
    return { lines: s.lines.slice(-VIEW_LINES), alerts: s.alerts.map((a) => ({ ...a })) };
  }

  /** Everything the scope keeps (at most MAX_LINES lines and MAX_ALERTS alerts), oldest first (copies). */
  all(scope: string): OpsView {
    const s = this.#scope(scope);
    return { lines: [...s.lines], alerts: s.alerts.map((a) => ({ ...a })) };
  }

  /** Empties every scope (the tests' reset hook). Loggers made before keep writing to their emptied scope. */
  clear(): void {
    for (const s of this.#scopes.values()) {
      s.lines.length = 0;
      s.alerts.length = 0;
    }
  }
}
