import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { parseVariant } from "../../presenter/src/content/parse.ts";

const run = promisify(execFile);
const port = (name: string, fallback: number) => process.env[name] ?? String(fallback);

/** Browser-facing origins of the running stack (published on 127.0.0.1 by the gateway). */
export const ORIGINS = {
  presenter: `http://127.0.0.1:${port("PRESENTER_PORT", 8080)}`,
  shop: `http://127.0.0.1:${port("SHOP_PORT", 8081)}`,
  portal: `http://127.0.0.1:${port("PORTAL_PORT", 8082)}`,
  intranet: `http://127.0.0.1:${port("INTRANET_PORT", 8083)}`,
  terminal: `http://127.0.0.1:${port("TERMINAL_PORT", 8090)}`,
  collector: `http://127.0.0.1:${port("COLLECTOR_PORT", 8091)}`,
};

export interface PageResult {
  status: number;
  text: string;
  /** The Location header (redirects are never followed), or "". */
  location: string;
  /** The raw Set-Cookie headers. */
  setCookies: string[];
}

const toResult = async (res: Response): Promise<PageResult> => ({
  status: res.status,
  text: await res.text(),
  location: res.headers.get("location") ?? "",
  setCookies: res.headers.getSetCookie(),
});

/** POSTs a form without following redirects: the result is the first hop, as a browser sees it. */
export async function postForm(url: string, fields: Record<string, string>, cookie?: string): Promise<PageResult> {
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  return toResult(res);
}

/** GETs a page without following redirects, optionally with a Cookie header. */
export async function getPage(url: string, cookie?: string): Promise<PageResult> {
  const res = await fetch(url, { redirect: "manual", headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(10_000) });
  return toResult(res);
}

/** POSTs a JSON body without following redirects. */
export async function postJson(url: string, body: unknown, cookie?: string): Promise<PageResult> {
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  return toResult(res);
}

/** GETs a page with a query string (encoded with URLSearchParams), without following redirects. */
export async function getQuery(url: string, params: Record<string, string>, cookie?: string): Promise<PageResult> {
  return getPage(`${url}?${new URLSearchParams(params).toString()}`, cookie);
}

/** Runs `fn` and returns its value with the milliseconds it took (for time-based blind injection). */
export async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const start = performance.now();
  const value = await fn();
  return { ms: performance.now() - start, value };
}

/** The `name=value` pair of the first Set-Cookie header, ready for a Cookie header. */
export const cookiePair = (r: PageResult): string => r.setCookies[0]?.split(";")[0] ?? "";

export function compose(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return composeWith({}, ...args);
}

/** `compose`, with a signal that kills the `docker compose` child when it aborts (the promise then rejects). */
async function composeWith(opts: { signal?: AbortSignal }, ...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run("docker", ["compose", ...args], { maxBuffer: 10_000_000, ...opts });
    return { code: 0, stdout, stderr };
  } catch (e) {
    if (opts.signal?.aborted) throw opts.signal.reason;
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof err.code === "number" ? err.code : 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

/** Runs a statement in the shop's MySQL (root, tab-separated rows without a header). Fake demo secret. */
export async function shopSql(sql: string): Promise<string> {
  const r = await compose("exec", "-T", "mysql", "mysql", "-uroot", "-pnordvik-demo-not-secret", "-N", "-B", "nordvik", "-e", sql); // secret-scan:allow
  if (r.code !== 0) throw new Error(`shopSql failed: ${r.stderr}`);
  return r.stdout;
}

/** Deletes the rows the XSS variants' demos add to the shop (ids from 1001 up). Needs the Task 5 tables. */
export async function resetXssRows(): Promise<void> {
  await shopSql("DELETE FROM reviews WHERE id >= 1001; DELETE FROM support_messages WHERE id >= 1001");
}

/** POSTs JSON to a presenter API with the presenter's exact Origin, as its own pages do. */
export async function presenterApi(path: string, body: unknown): Promise<PageResult> {
  const res = await fetch(`${ORIGINS.presenter}${path}`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/json", origin: ORIGINS.presenter },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  return toResult(res);
}

/** The attacker's collector log, as the lab serves it at /log.txt. */
export async function collectorLog(): Promise<string> {
  const res = await fetch(`${ORIGINS.collector}/log.txt`, { signal: AbortSignal.timeout(10_000) });
  return res.text();
}

/** Empties the collector's log file in the attacker box. */
export async function clearCollector(): Promise<void> {
  await inAttacker([": > ~/collector.log"]);
}

/** Runs PHP code in the intranet container (`php -r`; the code has no `<?php` tag). */
export async function intranetExec(code: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return compose("exec", "-T", "intranet", "php", "-r", code);
}

/** Removes the files the intranet lessons' demos leave under /tmp/archives. */
export async function clearIntranetTmp(): Promise<void> {
  await compose("exec", "-T", "intranet", "sh", "-c", "rm -rf /tmp/archives");
}

/** Runs a statement in the portal's Postgres over its local socket (unaligned, tuples only). */
export async function portalSql(sql: string): Promise<string> {
  const r = await compose("exec", "-T", "postgres", "psql", "-h", "/var/run/postgresql", "-U", "postgres", "-d", "nordvik", "-At", "-c", sql);
  if (r.code !== 0) throw new Error(`portalSql failed: ${r.stderr}`);
  return r.stdout;
}

/** The Demo step's fences of one kind from `content/<lesson>`, in order, as the content parser reads them. */
export async function demoFences(lesson: string, where = "attacker-terminal"): Promise<string[]> {
  const file = new URL(`../../content/${lesson}`, import.meta.url);
  const vars = { collector: new URL(ORIGINS.collector).host };
  const demo = parseVariant(await readFile(file, "utf8"), file.pathname, vars).steps.find((s) => s.name === "Demo")!;
  return demo.commands.filter((c) => c.where === where).map((c) => c.text);
}

/** Runs the lines in the attacker box's shell, from / (read-only; the jar lives in the home directory). */
export async function inAttacker(lines: string[], timeoutMs = 60_000): Promise<{ code: number; stdout: string; stderr: string }> {
  // On timeout the abort kills the `docker compose exec` child; the timer is cleared either way.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(new Error(`attacker command timed out after ${timeoutMs} ms`)), timeoutMs);
  try {
    return await composeWith({ signal: stop.signal }, "exec", "-T", "-w", "/", "attacker", "bash", "-c", lines.join("\n"));
  } finally {
    clearTimeout(timer);
  }
}

/** The image ID of a running service's container, from the Compose project (so `-p` and renames are followed). */
export async function imageOf(service: string): Promise<string> {
  const { stdout } = await compose("images", "--format", "json", service);
  const rows = JSON.parse(stdout || "[]") as { ID?: string; ContainerName?: string }[];
  const id = rows.find((r) => typeof r.ID === "string")?.ID;
  if (!id) throw new Error(`no image for ${service} in: ${stdout}`);
  return id;
}

export async function waitHealthy(service: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { stdout } = await compose("ps", "--format", "json", service);
    const rows = stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { Health?: string });
    if (rows.length > 0 && rows.every((r) => r.Health === "healthy")) return;
    if (Date.now() > deadline) throw new Error(`${service} not healthy after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/**
 * Reads a presenter trace stream (the server sends history first, then live events) until an event
 * matching `match` arrives. Returns that event, or throws once `ms` have passed without a match.
 */
export async function readTrace(
  variant: string,
  match: (event: Record<string, unknown>) => boolean,
  ms = 5000,
): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  let seen = 0;
  try {
    const res = await fetch(`${ORIGINS.presenter}/api/trace/${variant}`, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? ""; // keep the unfinished tail; the parsed lines are dropped
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(line.slice(5)) as Record<string, unknown>;
        } catch {
          continue; // not JSON: ignore
        }
        seen++;
        if (match(event)) return event;
      }
    }
  } catch (err) {
    if (!(err instanceof Error && err.name === "AbortError")) throw err;
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
  throw new Error(`no matching trace event for ${variant} within ${ms} ms (${seen} events seen)`);
}
