import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { MAILBOXES } from "../../mail/src/mailboxes.ts";
import type { OpsView } from "../../packages/ops-log/src/store.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import { OPTIONAL_SERVICES } from "../../presenter/src/config.ts";
import { parseVariant } from "../../presenter/src/content/parse.ts";
import { startCommand } from "../../presenter/src/views/variant.ts";
import { SEED_PASSWORDS } from "../../targets/shop/src/a02/seed-passwords.ts";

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
  mail: `http://127.0.0.1:${port("MAIL_PORT", 8092)}`,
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
export async function postForm(url: string, fields: Record<string, string>, cookie?: string, headers: Record<string, string> = {}): Promise<PageResult> {
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}), ...headers },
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
export async function postJson(url: string, body: unknown, cookie?: string, headers: Record<string, string> = {}): Promise<PageResult> {
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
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

/**
 * Every profile an optional service runs under (R15: `a06`, the converter). Each `docker compose` call names
 * them, so `ps` and `exec` see a profiled container while it runs; naming a profile starts nothing by itself.
 */
const PROFILE_ARGS = [...new Set(OPTIONAL_SERVICES.map((o) => o.profile))].flatMap((p) => ["--profile", p]);

/** `compose`, with a signal that kills the `docker compose` child when it aborts (the promise then rejects). */
async function composeWith(opts: { signal?: AbortSignal }, ...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run("docker", ["compose", ...PROFILE_ARGS, ...args], { maxBuffer: 10_000_000, ...opts });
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

/** The shop's seeded users, read from its seed (targets/shop/db/init.sql): username and the SQL of the password hash. */
export function seededShopUsers(): { username: string; hash: string }[] {
  const seed = readFileSync(new URL("../../targets/shop/db/init.sql", import.meta.url), "utf8");
  const insert = /INSERT INTO users \(username, email, password_hash, role\) VALUES([\s\S]*?);/.exec(seed)?.[1];
  if (!insert) throw new Error("init.sql has no INSERT INTO users");
  const rows = [...insert.matchAll(/\(\s*'([\w.]+)',\s*'[^']*',\s*(MD5\('[^']*'\))/g)].map((m) => ({ username: m[1]!, hash: m[2]! }));
  if (rows.length === 0) throw new Error("no users in init.sql");
  return rows;
}

/**
 * Puts the shop's users back as seeded: deletes every account a lesson signed up (second-order's hostile
 * names) and gives each seeded user its seeded password again (second-order changes the admin's).
 */
export async function restoreShopUsers(): Promise<void> {
  const users = seededShopUsers();
  const names = users.map((u) => `'${u.username}'`).join(",");
  await shopSql([`DELETE FROM users WHERE username NOT IN (${names})`, ...users.map((u) => `UPDATE users SET password_hash = ${u.hash} WHERE username = '${u.username}'`)].join("; "));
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

/**
 * Removes what the intranet lessons leave under /tmp: archives, the sign-in failure counters, the staff sessions,
 * Fjordprint's sessions and A09's Nordvik Ops · Logs files (`/tmp/ops`: the logs, the alerts and the backups).
 */
export async function clearIntranetTmp(): Promise<void> {
  await compose("exec", "-T", "intranet", "sh", "-c", "rm -rf /tmp/archives /tmp/nordvik-sso /tmp/nordvik-sso-sessions /tmp/fjordprint-sessions /tmp/handbook-sessions /tmp/ops");
}

/**
 * The intranet's twelve staff accounts in directory order, as targets/intranet/data/staff-accounts.php
 * holds them (sso.test.ts compares the two). Demo passwords, published in the lessons.
 */
export const A07_STAFF: readonly { username: string; name: string; secret: string }[] = [
  { username: "ingrid.sandberg", name: "Ingrid Sandberg", secret: "ingrid-sso-demo-only" }, // secret-scan:allow
  { username: "gustav.eklund", name: "Gustav Eklund", secret: "gustav-sso-demo-only" }, // secret-scan:allow
  { username: "maja.lindqvist", name: "Maja Lindqvist", secret: "maja-sso-demo-only" }, // secret-scan:allow
  { username: "oskar.persson", name: "Oskar Persson", secret: "oskar-sso-demo-only" }, // secret-scan:allow
  { username: "elin.bergstrom", name: "Elin Bergström", secret: "elin-sso-demo-only" }, // secret-scan:allow
  { username: "henrik.dahl", name: "Henrik Dahl", secret: "Fjord-Admin-2019" }, // secret-scan:allow
  { username: "linnea.forsberg", name: "Linnea Forsberg", secret: "Kanelbulle1" }, // secret-scan:allow
  { username: "anders.wallin", name: "Anders Wallin", secret: "anders-sso-demo-only" }, // secret-scan:allow
  { username: "saga.nilsson", name: "Saga Nilsson", secret: "saga-sso-demo-only" }, // secret-scan:allow
  { username: "mattias.holmgren", name: "Mattias Holmgren", secret: "Vinter2021!" }, // secret-scan:allow
  { username: "freja.ostberg", name: "Freja Östberg", secret: "freja-sso-demo-only" }, // secret-scan:allow
  { username: "viktor.strand", name: "Viktor Strand", secret: "viktor-sso-demo-only" }, // secret-scan:allow
];

/** A lesson mode's intranet base URL, with its trailing slash: `http://127.0.0.1:8083/v/<id>/<mode>/`. */
export const intranetBase = (id: string, mode: string): string => `${ORIGINS.intranet}/v/${id}/${mode}/`;

/** Signs in on an intranet mode's staff sign-on (a base as `intranetBase` gives it) and returns the `NORDVIK_SSO` cookie pair; the sign-in must answer 303. */
export async function intranetSignIn(base: string, staff: string, secret: string): Promise<string> {
  const url = `${base.endsWith("/") ? base : `${base}/`}sso/login`;
  const r = await postForm(url, { staff, secret });
  if (r.status !== 303) throw new Error(`intranet sign-in as ${staff} at ${base} answered ${r.status}: ${r.text.slice(0, 200)}`);
  // The last one counts, as in a browser: a sign-in without a session starts one, then
  // session_regenerate_id sends the new id in a second Set-Cookie.
  const pair = r.setCookies.map((c) => c.split(";")[0]!).filter((c) => c.startsWith("NORDVIK_SSO=")).at(-1);
  if (!pair) throw new Error(`intranet sign-in as ${staff} at ${base} set no NORDVIK_SSO cookie`);
  return pair;
}

/** Runs a statement in the portal's Postgres over its local socket (unaligned, tuples only). */
export async function portalSql(sql: string): Promise<string> {
  const r = await compose("exec", "-T", "postgres", "psql", "-h", "/var/run/postgresql", "-U", "postgres", "-d", "nordvik", "-At", "-c", sql);
  if (r.code !== 0) throw new Error(`portalSql failed: ${r.stderr}`);
  return r.stdout;
}

/**
 * The portal rows the A01 lessons change, as targets/portal/db/init.sql seeds them (portal-app.test.ts
 * checks this against the file). Demo passwords, published in the lessons.
 */
export const A01_PORTAL_SEED = {
  customers: [
    { id: 1, username: "admin", fullName: "Nordvik Administration", email: "admin@nordvik.example", city: "Gothenburg", secret: "nordvik-admin-demo-only", role: "admin", iban: "SE00 1111 2222 3333 4444 5559" }, // secret-scan:allow
    { id: 2, username: "erik.lund", fullName: "Erik Lund", email: "erik.lund@nordvik.example", city: "Uppsala", secret: "lingonberry-2021", role: "customer", iban: "SE00 1111 2222 3333 4444 5555" }, // secret-scan:allow
    { id: 3, username: "anna.berg", fullName: "Anna Berg", email: "anna.berg@nordvik.example", city: "Malmo", secret: "midsommar-pole-7", role: "customer", iban: "SE00 1111 2222 3333 4444 5556" }, // secret-scan:allow
    { id: 4, username: "sofia.nyman", fullName: "Sofia Nyman", email: "sofia.nyman@nordvik.example", city: "Lulea", secret: "cloudberry-jam-3", role: "customer", iban: "SE00 1111 2222 3333 4444 5557" }, // secret-scan:allow
    { id: 5, username: "lars.holm", fullName: "Lars Holm", email: "lars.holm@nordvik.example", city: "Ostersund", secret: "northern-lights-9", role: "customer", iban: "SE00 1111 2222 3333 4444 5558" }, // secret-scan:allow
  ],
  /** Invoice statuses by id (1 to 13; 13 is Anna's second open invoice, NV-2021-0205). */
  invoiceStatuses: ["paid", "paid", "open", "paid", "paid", "open", "paid", "overdue", "paid", "open", "open", "paid", "open"],
  /** Fixed public ids the lessons name (idor-uuid-leak), as the seed writes them. */
  publicIds: { "NV-2021-0187": "704288b9-d4e7-4498-b424-dce8bbc8b1b4", "NV-2021-0192": "358f549c-19a8-4671-aac7-099bf9edd408" } as Readonly<Record<string, string>>,
};

/** A SQL string literal (the seed values are constants, but quote them properly anyway). */
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * Puts back every portal row the A01 lessons change, in one `portalSql` call: the customers'
 * passwords, roles and profiles, the invoice statuses, the account settings, and no delegates.
 * It can't clear the portal's sessions (they live in the portal's memory), so a test signs in fresh
 * after a reset rather than reusing a session from before it.
 */
export async function resetA01Portal(): Promise<void> {
  const { customers, invoiceStatuses } = A01_PORTAL_SEED;
  const people = customers.map((c) => `(${c.id}, ${lit(c.fullName)}, ${lit(c.email)}, ${lit(c.city)}, ${lit(c.secret)}, ${lit(c.role)})`).join(", ");
  const statuses = invoiceStatuses.map((s, i) => `(${i + 1}, ${lit(s)})`).join(", ");
  const settings = customers.map((c) => `(${c.id}, ${lit(c.email)}, ${lit(c.iban)})`).join(", ");
  await portalSql(`BEGIN;
UPDATE customers c SET full_name = s.full_name, email = s.email, city = s.city, role = s.role, password_hash = crypt(s.secret, gen_salt('bf', 8))
  FROM (VALUES ${people}) AS s (id, full_name, email, city, secret, role) WHERE c.id = s.id;
UPDATE invoices i SET status = s.status FROM (VALUES ${statuses}) AS s (id, status) WHERE i.id = s.id;
DELETE FROM delegates;
DELETE FROM customer_settings;
INSERT INTO customer_settings (customer_id, einvoice_email, refund_iban) VALUES ${settings};
COMMIT;`);
}

/** The customers' Fjordpost mailboxes and their demo passwords (address → secret), as the mail service holds them. */
export const A07_MAILBOXES: Readonly<Record<string, string>> = MAILBOXES;

/**
 * resetA01Portal, then empties what the A07 lessons add: sign-in codes, reset links, remember-me
 * tokens and reset codes. It runs as `postgres`, so the portal role's missing DELETE grant doesn't matter.
 */
export async function resetA07Portal(): Promise<void> {
  await resetA01Portal();
  await portalSql("BEGIN; DELETE FROM mfa_codes; DELETE FROM reset_tokens; DELETE FROM remember_tokens; DELETE FROM password_resets; COMMIT;");
}

/** A shell word in single quotes. */
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The mail service, as the attacker box reaches it (directly on nordvik; the gateway's MAIL_PORT refuses nordvik sources). */
const MAIL = "http://10.68.0.15:8025";

/**
 * Signs in to a Fjordpost mailbox from the attacker box (curl, a jar of its own) and returns the inbox's
 * HTML. The portal mails after it has answered, so with `until` it reads again (for up to 3 s) until
 * the inbox shows that text, and returns the last inbox either way.
 */
export async function readMailbox(address: string, secret: string, until?: string | RegExp): Promise<string> {
  const deadline = Date.now() + 3000;
  for (;;) {
    const jar = `/tmp/mailbox-${crypto.randomUUID()}.jar`;
    const r = await inAttacker([
      `curl -s -m 5 -c ${jar} -o /dev/null --data-urlencode address=${shq(address)} --data-urlencode secret=${shq(secret)} ${MAIL}/login`,
      `curl -s -m 5 -b ${jar} ${MAIL}/`,
      `rm -f ${jar}`,
    ]);
    if (!r.stdout.includes("Fjordpost Mail")) throw new Error(`no mailbox page for ${address}: ${r.stdout.slice(0, 200)}${r.stderr}`);
    const found = until === undefined || (typeof until === "string" ? r.stdout.includes(until) : until.test(r.stdout));
    if (found || Date.now() > deadline) return r.stdout;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** Times `fn`: one warm-up run that is discarded, then `n` sequential runs, in milliseconds. */
export async function samples(n: number, fn: () => Promise<unknown>): Promise<number[]> {
  await fn();
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await timed(fn)).ms);
  return out;
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

/** A lesson mode's portal base URL, as the browser reaches it: `http://127.0.0.1:8082/v/<id>/<mode>`. */
export const portalBase = (id: string, mode: string): string => `${ORIGINS.portal}/v/${id}/${mode}`;

/** Signs in on a portal base (a mode's or `/app`) and returns the session's cookie pair; the sign-in must answer 303. */
export async function portalSignIn(base: string, user: string, secret: string): Promise<string> {
  const r = await postForm(`${base}/login`, { customer: user, secret });
  if (r.status !== 303) throw new Error(`portal sign-in as ${user} at ${base} answered ${r.status}: ${r.text.slice(0, 200)}`);
  const pair = r.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("nordvik_portal_session="));
  if (!pair) throw new Error(`portal sign-in as ${user} at ${base} set no session cookie`);
  return pair;
}

/**
 * The Victim pane's side of a use-cookie page: GET the collector's `phish/use-cookie-<variant>/<mode>`, take
 * the cookies it sets (their Path is checked by the caller through `setCookies`) and the page it redirects to, and
 * fetch that page with them. `landing` is the target's own page, as the browser then shows it.
 */
export async function replayUseCookie(variant: string, mode: string): Promise<{ status: number; setCookies: string[]; location: string; landing: PageResult }> {
  const res = await fetch(`${ORIGINS.collector}/phish/use-cookie-${variant}/${mode}`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  const setCookies = res.headers.getSetCookie();
  const location = res.headers.get("location") ?? "";
  const cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
  const landing: PageResult = res.status === 303 ? await getPage(location, cookie) : { status: res.status, text: "", location: "", setCookies: [] };
  return { status: res.status, setCookies, location, landing };
}

/** The Demo step's fences of one kind from `content/<lesson>`, in order, as the content parser reads them. */
export async function demoFences(lesson: string, where = "attacker-terminal"): Promise<string[]> {
  const file = new URL(`../../content/${lesson}`, import.meta.url);
  const vars = { collector: new URL(ORIGINS.collector).host };
  const demo = parseVariant(await readFile(file, "utf8"), file.pathname, vars).steps.find((s) => s.name === "Demo")!;
  return demo.commands.filter((c) => c.where === where).map((c) => c.text);
}

/**
 * The one Demo fence of kind `where` in `content/<lesson>` whose text matches (a RegExp, or a string
 * the text must contain). Picking by content keeps a stack test on the right fence when a lesson's
 * fences are reordered or cut; it throws when none or several match.
 */
export async function demoFence(lesson: string, where: string, match: RegExp | string): Promise<string> {
  const hits = (await demoFences(lesson, where)).filter((t) => (typeof match === "string" ? t.includes(match) : new RegExp(match.source, match.flags.replace(/[gy]/g, "")).test(t)));
  if (hits.length !== 1) throw new Error(`${lesson}: expected one ${where} Demo fence matching ${String(match)}, found ${hits.length}`);
  return hits[0]!;
}

/**
 * The attacker's output as lines, with portal-login.py's jar list cut to the portal session: the jar
 * (`~/<mode>.jar`) is shared by every lesson, so it may still hold another lesson's cookies.
 */
export function attackerLines(stdout: string): string[] {
  return stdout
    .trim()
    .split("\n")
    .map((l) => l.replace(/ {2}\((~\/[\w-]+\.jar): ([\w,.-]+)\)$/, (all, jar: string, names: string) => (names.split(",").includes("nordvik_portal_session") ? `  (${jar}: nordvik_portal_session)` : all)));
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

/** The image reference the service's running container was created from (usable with `docker run`; an image ID from `inspect` is not always, with the containerd image store). */
export async function imageOf(service: string): Promise<string> {
  const { stdout } = await compose("ps", "-q", service);
  const container = stdout.trim().split("\n")[0];
  if (!container) throw new Error(`no running container for ${service}`);
  const { stdout: ref } = await run("docker", ["inspect", "--format", "{{.Config.Image}}", container]);
  const image = ref.trim();
  if (!image) throw new Error(`no image for ${service} in: ${ref}`);
  await run("docker", ["image", "inspect", "--format", "{{.Id}}", image]);
  return image;
}

/** The rows of `docker compose ps --format json`: one object per line (Compose 2.21+), or one JSON array (older). */
export function composePsRows(stdout: string): { Health?: string }[] {
  const text = stdout.trim();
  if (text.startsWith("[")) return JSON.parse(text) as { Health?: string }[];
  return text.split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as { Health?: string });
}

export async function waitHealthy(service: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { stdout } = await compose("ps", "--format", "json", service);
    const rows = composePsRows(stdout);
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

export interface TraceCursor {
  /** The first event after the cursor that matches, waiting up to `ms` for it to arrive. */
  next(match: (event: Record<string, unknown>) => boolean, ms?: number): Promise<Record<string, unknown>>;
  close(): void;
}

const openCursors = new Set<TraceCursor>();

/** Closes every cursor still open (for `afterEach`, so a failed test leaves no stream behind). */
export function closeTraceCursors(): void {
  for (const c of openCursors) c.close();
}

/**
 * An order-based position in a variant's trace: events written after this call, in the order the
 * presenter stored them, whatever the clocks say. It opens the variant's stream and keeps it open:
 * the store keeps only the last 200 events, and a Reset of the target clears the variant's history,
 * so a position in the history alone could be pushed out or wiped. Then it has `service` post a
 * sentinel note to the trace intake from its own container and waits for it in the stream: every event a later action causes arrives after it. The sentinel is a real event, so the
 * presenter's trace strip shows it (`test cursor <id>`). The stream is not awaited before the sentinel
 * goes out: with no history the server sends nothing, not even its headers, until an event arrives.
 * Whether the sentinel then comes in the history or live, everything after it is newer.
 */
export async function traceCursor(variant: string, service = "portal", mode = "fixed"): Promise<TraceCursor> {
  const id = `test cursor ${crypto.randomUUID()}`;
  const ctrl = new AbortController();
  const after: Record<string, unknown>[] = [];
  let seen = false;
  let wake: () => void = () => {};
  let ended = false;
  const stream = fetch(`${ORIGINS.presenter}/api/trace/${variant}`, { signal: ctrl.signal });
  void (async () => {
    const dec = new TextDecoder();
    let buf = "";
    try {
      const reader = (await stream).body!.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          let event: Record<string, unknown>;
          try {
            event = JSON.parse(line.slice(5)) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (seen) after.push(event);
          else if (event["detail"] === id) seen = true;
        }
        wake();
      }
    } catch {
      // aborted by close()
    } finally {
      ended = true;
      wake();
    }
  })();
  const waitFor = async <T>(found: () => T | undefined, ms: number, what: string): Promise<T> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const hit = found();
      if (hit !== undefined) return hit;
      const left = deadline - Date.now();
      if (left <= 0 || ended) throw new Error(`${what} (${after.length} events after the cursor)`);
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left);
        wake = () => {
          clearTimeout(t);
          resolve();
        };
      });
    }
  };
  const cursor: TraceCursor = {
    next: (match, ms = 5000) => waitFor(() => after.find(match), ms, `no matching trace event for ${variant} after the cursor within ${ms} ms`),
    close() {
      ctrl.abort();
      openCursors.delete(cursor);
    },
  };
  openCursors.add(cursor);
  try {
    const event = JSON.stringify({ service, variant, mode, kind: "note", detail: id, at: Date.now() });
    // The intranet has no Node: it posts with PHP's HTTP stream, as its trace.php does.
    const body = Buffer.from(event).toString("base64");
    const post = service === "intranet"
      ? [
        "php", "-r",
        `$c = stream_context_create(['http' => ['method' => 'POST', 'header' => "Content-Type: application/json\\r\\n", 'content' => base64_decode('${body}'), 'timeout' => 5, 'ignore_errors' => true]]);`
          + " $a = @file_get_contents(getenv('TRACE_ENDPOINT'), false, $c);"
          + " exit($a !== false && preg_match('#^HTTP/\\S+ 204#', $http_response_header[0] ?? '') === 1 ? 0 : 1);",
      ]
      : ["node", "-e", `fetch(process.env.TRACE_ENDPOINT,{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(event)}}).then(r=>{if(r.status!==204)process.exit(1)},()=>process.exit(1))`];
    const r = await compose("exec", "-T", service, ...post);
    if (r.code !== 0) throw new Error(`the sentinel trace event was refused: ${r.stdout}${r.stderr}`);
    await waitFor(() => (seen ? true : undefined), 5000, `the sentinel never reached the ${variant} stream`);
  } catch (err) {
    cursor.close();
    throw err;
  }
  return cursor;
}

/**
 * Requests an A10 stand-in service has seen on its network address since it started, read from its
 * loopback-only `/__count` (a second listener on 127.0.0.1, so the read itself is not counted). A Fixed
 * test reads it before and after: unchanged means that no request arrived.
 */
export async function standInCount(service: "ops" | "metadata" | "partner"): Promise<number> {
  const r = await compose("exec", "-T", service, "node", "-e", "fetch('http://127.0.0.1:80/__count').then(r=>r.text()).then(t=>console.log(t),()=>process.exit(1))");
  const n = Number(r.stdout.trim());
  if (r.code !== 0 || r.stdout.trim() === "" || !Number.isInteger(n)) throw new Error(`standInCount(${service}) failed: ${r.stdout}${r.stderr}`);
  return n;
}

/**
 * A partner log, oldest first: `deliveries` (hooks.ledgerly.example's webhooks) or `imports`
 * (invoices.ledgerly.example's fetches, with their Authorization header). Served only on partner's
 * loopback status listener, so nothing on `internet` (the attacker's public server) can read them.
 */
export async function partnerLog(log: "deliveries" | "imports"): Promise<Record<string, string>[]> {
  const r = await compose("exec", "-T", "partner", "node", "-e", `fetch('http://127.0.0.1:80/__log/${log}').then(r=>r.text()).then(t=>console.log(t),()=>process.exit(1))`);
  if (r.code !== 0) throw new Error(`partnerLog(${log}) failed: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout) as Record<string, string>[];
}

/** An A10 lesson mode's base URL on the portal, as the browser reaches it. */
export const a10Base = (id: string, mode: Mode): string => portalBase(id, mode);

/** Signs in as Anna Berg (the A10 attacker, `anna.berg`) on an A10 mode's base and returns her session cookie pair. */
export const a10SignIn = (base: string): Promise<string> => portalSignIn(base, "anna.berg", "midsommar-pole-7"); // secret-scan:allow

/** A command in the portal container; `node -e` code that prints, and exits 1 on any failure. */
const inPortal = (code: string) => compose("exec", "-T", "portal", "node", "-e", code);

/**
 * Puts the A10 state back between cases: the attacker collector's log, the portal's stored logos (its
 * test hook answers only the container's own loopback), every service notice in Redis (`notice:*`, found
 * with SCAN: KEYS is refused by Redis's ACL) and the partner's two logs. Per-mode state otherwise (R11).
 */
export async function resetA10(): Promise<void> {
  await clearCollector();
  const hook = await inPortal("fetch('http://127.0.0.1:3000/__test/a10/reset',{method:'POST'}).then(r=>r.text()).then(t=>process.exit(t==='ok'?0:1),()=>process.exit(1))");
  if (hook.code !== 0) throw new Error(`the portal's A10 reset hook failed: ${hook.stdout}${hook.stderr}`);
  const redis = (...args: string[]) => compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", ...args);
  const keys = (await redis("--scan", "--pattern", "notice:*")).stdout.split("\n").map((k) => k.trim()).filter(Boolean);
  if (keys.length) {
    const del = await redis("DEL", ...keys);
    if (del.code !== 0) throw new Error(`redis DEL of the notices failed: ${del.stdout}${del.stderr}`);
  }
  const partner = await compose("exec", "-T", "partner", "node", "-e", "fetch('http://127.0.0.1:80/__log/reset',{method:'POST'}).then(r=>r.text()).then(t=>process.exit(t==='ok'?0:1),()=>process.exit(1))");
  if (partner.code !== 0) throw new Error(`the partner's log reset failed: ${partner.stdout}${partner.stderr}`);
}

// --- A02 (shop) ---

/** Runs JavaScript in mongosh as the shop's own user on the Club database (fake demo password). */
export function clubShell(js: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return compose("exec", "-T", "mongo", "mongosh", "--quiet", "--norc", "-u", "shop", "-p", "nordvik-demo-not-secret", "--authenticationDatabase", "club", "club", "--eval", js); // secret-scan:allow
}

/** Deletes every Club points grant, so each A02 shop test starts from the members' base points. */
export async function resetA02Shop(): Promise<void> {
  const r = await clubShell("db.points_grants.deleteMany({}).acknowledged");
  if (r.code !== 0 || r.stdout.trim() !== "true") throw new Error(`resetA02Shop failed: ${r.stdout}${r.stderr}`);
}

const decodeEntities = (s: string): string => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * The dump of a hashing lesson, as the lesson takes it (R5): the live A03 `sqli-union-enumeration`
 * Vulnerable search, mounted at `search` in the variant's mode, asked from the attacker box for
 * `username, 0, password_hash` of the mode's scope. Returns `user:hash` lines (the stolen rows of the
 * shop's results table: name cell, description cell), every page, one line per seeded account.
 */
export async function shopDump(id: string, mode: string): Promise<string> {
  const q = `x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = '${id}/${mode}' -- -`;
  const names = new Set(SEED_PASSWORDS.map((s) => s.username));
  const found = new Map<string, string>();
  for (let page = 1; page <= 20; page++) {
    const url = `http://10.68.0.11:3000/v/${id}/${mode}/search`;
    const r = await inAttacker([`curl -s -G ${JSON.stringify(url)} --data-urlencode ${JSON.stringify(`q=${q}`)} --data-urlencode page=${page}`]);
    if (r.code !== 0) throw new Error(`shopDump: curl failed: ${r.stderr}`);
    const rows = [...r.stdout.matchAll(/<tr><td class="cell-clip">(.*?)<\/td><td class="cell-clip muted-cell">(.*?)<\/td><td class="num">/g)];
    for (const m of rows) if (names.has(decodeEntities(m[1]!))) found.set(decodeEntities(m[1]!), decodeEntities(m[2]!));
    if (!/>Next<\/a>/.test(r.stdout)) break;
  }
  return SEED_PASSWORDS.filter((s) => found.has(s.username)).map((s) => `${s.username}:${found.get(s.username)}`).join("\n");
}

// --- A02 (portal) ---

/** The mode's base URL on the portal's published port, with a trailing slash (a lesson's own pages hang under it). */
export const a02Base = (id: string, mode: string): string => `${portalBase(id, mode)}/`;

/**
 * Puts back what the A02 portal lessons leave behind: every share link, the Wi-Fi capture the hotel proxy
 * wrote and the collector's log. (The portal's Math state and sessions live in its process: a test that
 * needs draw 1 restarts the portal.)
 */
export async function resetA02Portal(): Promise<void> {
  await portalSql("DELETE FROM share_links;");
  const wifi = await compose("exec", "-T", "attacker", "sh", "-c", ": > /tmp/wifi/capture.log");
  if (wifi.code !== 0) throw new Error(`resetA02Portal: the Wi-Fi capture was not emptied: ${wifi.stderr}`);
  await clearCollector();
}

/**
 * A token as a lesson's helper builds it: base64url(header) . base64url(payload) . signature. `sign` gets
 * the signing input (`header.payload`) and returns the signature bytes; without it the signature is empty
 * (what `alg: none` sends).
 */
export function forgeJwt(header: object, payload: object, sign?: (data: string) => Buffer): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const data = `${part(header)}.${part(payload)}`;
  return `${data}.${sign ? sign(data).toString("base64url") : ""}`;
}

/** Runs `/opt/tools/<name>` in the attacker box, as the fences do (args as an argv array), and returns its stdout. */
export async function attackerTool(name: string, ...args: string[]): Promise<string> {
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(name)) throw new Error(`attackerTool: bad tool name ${JSON.stringify(name)}`);
  const r = await compose("exec", "-T", "attacker", `/opt/tools/${name}`, ...args);
  if (r.code !== 0) throw new Error(`attackerTool ${name} exited ${r.code}: ${r.stderr}${r.stdout}`);
  return r.stdout;
}

// --- A05 (storage) ---

/** The storage stand-in's buckets, one per mode (`nordvik-shop-assets-<mode>`). */
export const storageBucket = (mode: Mode): string => `nordvik-shop-assets-${mode}`;

/**
 * A request to the storage stand-in from the attacker box (`http://storage:9000<path>`, path-style), with
 * curl: anonymous, or `signed` with the attacker's own AWS profile (curl's SigV4, the empty body's hash).
 * `method` defaults to GET; HEAD uses `--head` (its `text` is then the response's headers). The answer's
 * Content-Type is `contentType`.
 */
export async function storageRequest(path: string, opts: { signed?: boolean; method?: string; headers?: Record<string, string> } = {}): Promise<PageResult & { contentType: string }> {
  if (!/^\/[\w\-./?=&%~]*$/.test(path)) throw new Error(`storageRequest: unexpected path ${path}`);
  const method = opts.method ?? "GET";
  if (!/^[A-Z]+$/.test(method)) throw new Error(`storageRequest: unexpected method ${method}`);
  const headers = Object.entries(opts.headers ?? {}).map(([k, v]) => {
    if (!/^[\w-]+$/.test(k) || !/^[\w\-=" ,./]*$/.test(v)) throw new Error(`storageRequest: unexpected header ${k}: ${v}`);
    return `-H '${k}: ${v}'`;
  });
  const sign = opts.signed ? `--aws-sigv4 aws:amz:eu-north-1:s3 --user "$(aws configure get aws_access_key_id):$(aws configure get aws_secret_access_key)"` : "";
  const how = method === "HEAD" ? "--head" : `-X ${method}`;
  const r = await inAttacker(
    [`b=$(mktemp); curl -s -m 5 ${how} ${sign} ${headers.join(" ")} -o "$b" -w '%{http_code} %{content_type}\\n' 'http://storage:9000${path}'; cat "$b"; rm -f "$b"`],
    15_000,
  );
  const [first, ...rest] = r.stdout.split("\n");
  const [status, contentType = ""] = (first ?? "").split(" ");
  if (!/^\d{3}$/.test(status ?? "")) throw new Error(`storageRequest ${method} ${path} failed: ${r.stdout}${r.stderr}`);
  return { status: Number(status), text: rest.join("\n"), location: "", setCookies: [], contentType };
}

// --- A05 (lessons) ---

/** A shop lesson mode's base URL, without a trailing slash (as `portalBase`): `http://127.0.0.1:8081/v/<id>/<mode>`. */
export const shopBase = (id: string, mode: string): string => `${ORIGINS.shop}/v/${id}/${mode}`;

/** Each A05 lesson's target, as the plan's lesson table and the lesson's front matter say. */
export const A05_TARGETS: Readonly<Record<string, "shop" | "portal" | "intranet">> = {
  "default-credentials": "intranet",
  "verbose-errors": "portal",
  "debug-switch-user": "shop",
  "exposed-git": "intranet",
  "xxe-file-read": "intranet",
  "public-bucket": "shop",
  "cors-reflect-origin": "portal",
  clickjacking: "portal",
};

/** An A05 lesson mode's base URL on its target's published port, **with** the trailing slash: `<origin>/v/<id>/<mode>/`. */
export function a05Base(id: string, mode: string): string {
  const target = A05_TARGETS[id];
  if (target === undefined) throw new Error(`a05Base: ${id} is not an A05 lesson`);
  return `${ORIGINS[target]}/v/${id}/${mode}/`;
}

/**
 * resetA01Portal (R22: A05 lessons read the seeded invoices and refund accounts A01 lessons change), then
 * what the clickjacking lesson changes: no delegates, and every share request back to pending. Those tables come
 * with Task 11, and lessons before it reset with this too, so that part runs only where they exist; the A01 part
 * always runs.
 */
export async function resetA05Portal(): Promise<void> {
  await resetA01Portal();
  await portalSql(`DO $$ BEGIN
  IF to_regclass('public.a05_delegates') IS NOT NULL THEN DELETE FROM a05_delegates; END IF;
  IF to_regclass('public.a05_share_requests') IS NOT NULL THEN UPDATE a05_share_requests SET status = 'pending'; END IF;
END $$;`);
}

/** What the intranet A05 lessons leave under /tmp: the same folders as every intranet lesson. */
export const resetA05Intranet = clearIntranetTmp;

// --- A06 (lessons) ---

/**
 * Fails loudly unless the service's container runs and is healthy: a lesson whose service sits behind a Compose
 * profile (the converter, R15) must not pass or fail for a reason nobody sees. The error says how to start it.
 */
export async function requireService(name: string): Promise<void> {
  const { stdout } = await compose("ps", "--format", "json", name);
  const rows = composePsRows(stdout);
  if (rows.length > 0 && rows.every((r) => r.Health === "healthy")) return;
  const profile = OPTIONAL_SERVICES.find((o) => o.name === name)?.profile;
  throw new Error(`${name} isn't running and healthy: start it with ${startCommand(name, profile)}`);
}

/** Each A06 lesson's target, as the plan's lesson table and the lesson's front matter say. */
export const A06_TARGETS: Readonly<Record<string, "shop" | "portal" | "intranet">> = {
  "lodash-pollution": "portal",
  "jquery-xss": "shop",
  "shellshock-cgi": "intranet",
  "imagemagick-file-read": "portal",
};

/** An A06 lesson mode's base URL on its target's published port, **with** the trailing slash: `<origin>/v/<id>/<mode>/`. */
export function a06Base(id: string, mode: string): string {
  const target = A06_TARGETS[id];
  if (target === undefined) throw new Error(`a06Base: ${id} is not an A06 lesson`);
  return `${ORIGINS[target]}/v/${id}/${mode}/`;
}

/**
 * The reviews the jquery-xss lesson posts (R17: `nordvik_a06.a06_reviews`, scoped per mode): every row that is not
 * the seed's. The table has a schema of its own, so the A03 lessons' table listings of `nordvik` stay as they are.
 */
export async function resetA06Shop(): Promise<void> {
  await shopSql("DELETE FROM nordvik_a06.a06_reviews WHERE seed = false");
}

/**
 * The lodash lesson's polluted prototypes live in its three per-mode children (R9, R10): the portal's loopback test
 * hook kills and respawns them, and answers `ok` once all three are healthy again.
 */
export async function resetA06Lodash(): Promise<void> {
  const hook = await inPortal("fetch('http://127.0.0.1:3000/__test/a06/lodash/respawn',{method:'POST'}).then(r=>r.text()).then(t=>process.exit(t==='ok'?0:1),()=>process.exit(1))");
  if (hook.code !== 0) throw new Error(`the portal's A06 lodash respawn hook failed: ${hook.stdout}${hook.stderr}`);
}

/**
 * resetA01Portal (the A06 portal lessons sign Anna in and read the seeded customers), then the avatars the
 * imagemagick lesson stores (R17: `a06_avatars`, scoped per mode). The table comes with that lesson's task, so
 * the avatar part runs only where it exists; the A01 part always runs.
 */
export async function resetA06Portal(): Promise<void> {
  await resetA01Portal();
  await portalSql(`DO $$ BEGIN
  IF to_regclass('public.a06_avatars') IS NOT NULL THEN DELETE FROM a06_avatars; END IF;
END $$;`);
}

// --- A08 (harness, Task 2) ---
// The A08 services sit behind the a08 profile (R11). A test file names the ones it uses in
// `before(() => requireServices([...]))`; the resets below touch a service only while it runs, and a table only
// once the lesson task that creates it has landed, so every A08 test file can share them from the start.

/** requireService for each name, in order (F8): the first one that isn't running and healthy fails with its start command. */
export async function requireServices(names: readonly string[]): Promise<void> {
  for (const name of names) await requireService(name);
}

/** Whether the service has a running container (a profiled one may simply not be started). */
export async function serviceRunning(name: string): Promise<boolean> {
  const { stdout } = await compose("ps", "-q", name);
  return stdout.trim() !== "";
}

/**
 * The optional services a Reset of these targets (or "all") also restarts (R11: `resetsWith`), in their configured
 * order, as `/api/reset` lists them after the targets: those that run. A stack started without a profile has none.
 */
export async function optionalResets(targets: readonly string[] | "all"): Promise<string[]> {
  const names: string[] = [];
  for (const o of OPTIONAL_SERVICES) {
    const resets = (o.resetsWith ?? []).some((t) => targets === "all" || targets.includes(t));
    if (resets && (await serviceRunning(o.name))) names.push(o.name);
  }
  return names;
}

/**
 * POSTs to a loopback-only hook inside a service's container (`node -e`), which must answer `ok`. The A08
 * stand-ins keep their reset hooks on 127.0.0.1, like partner's logs, so nothing on their networks can call them.
 */
async function loopbackHook(service: string, url: string): Promise<void> {
  const r = await compose("exec", "-T", service, "node", "-e", `fetch(${JSON.stringify(url)},{method:'POST'}).then(r=>r.text()).then(t=>process.exit(t==='ok'?0:1),()=>process.exit(1))`);
  if (r.code !== 0) throw new Error(`${service}'s hook ${url} failed: ${r.stdout}${r.stderr}`);
}

/** The vendor stand-in's reset (R10): the CDN's six files back to Fjordpay 2.4.1, and the public npm stand-in emptied. */
export const VENDORS_RESET = "http://127.0.0.1:80/__reset";
/** The desktop agent's reset (Task 9): each mode's instance back to 4.2.0, its log and staging folder emptied. */
export const AGENT_RESET = "http://127.0.0.1:4400/__reset";

const MODES = ["vulnerable", "naive", "fixed"] as const;

/** Each A08 lesson's target, as the plan's lesson table and the lesson's front matter say. */
export const A08_TARGETS: Readonly<Record<string, "shop" | "portal" | "intranet">> = {
  "unsigned-cookie": "shop",
  "unsigned-webhook": "shop",
  "script-without-sri": "shop",
  "insecure-deserialization": "portal",
  "dependency-confusion": "intranet",
  "unsigned-update": "portal",
};

/** An A08 lesson mode's base URL on its target's published port, **with** the trailing slash: `<origin>/v/<id>/<mode>/`. */
export function a08Base(id: string, mode: string): string {
  const target = A08_TARGETS[id];
  if (target === undefined) throw new Error(`a08Base: ${id} is not an A08 lesson`);
  return `${ORIGINS[target]}/v/${id}/${mode}/`;
}

/**
 * Anna's order 1042 as each unsigned-webhook mode's Orders page starts (R3: 1 290 kr, awaiting payment). The
 * table (`a08_orders (scope, id, customer, total, status)`) and its seed come with Task 5, whose init.sql seeds
 * exactly these values; resetA08Shop writes them back.
 */
export const A08_ORDER_SEED = { id: 1042, customer: "anna.berg", total: 1290, status: "awaiting" } as const;

/** The shop's MySQL schema that holds `table`, or null while no lesson task has created it. */
async function shopSchemaOf(table: string): Promise<string | null> {
  const out = (await shopSql(`SELECT table_schema FROM information_schema.tables WHERE table_name = ${lit(table)}`)).trim();
  return out === "" ? null : out.split("\n")[0]!.trim();
}

/**
 * The A08 shop lessons' state: Anna's orders reseeded and the webhook events forgotten (once Task 5 made the
 * tables), the vendor stand-in reset (while it runs) and the collector's callbacks emptied (the skimmer beacons there).
 */
export async function resetA08Shop(): Promise<void> {
  const orders = await shopSchemaOf("a08_orders");
  if (orders !== null) {
    const { id, customer, total, status } = A08_ORDER_SEED;
    const rows = MODES.map((m) => `(${lit(`unsigned-webhook/${m}`)}, ${id}, ${lit(customer)}, ${total}, ${lit(status)})`).join(", ");
    await shopSql(`DELETE FROM \`${orders}\`.a08_orders; INSERT INTO \`${orders}\`.a08_orders (scope, id, customer, total, status) VALUES ${rows};`);
  }
  const events = await shopSchemaOf("a08_events");
  if (events !== null) await shopSql(`DELETE FROM \`${events}\`.a08_events;`);
  if (await serviceRunning("vendors")) await loopbackHook("vendors", VENDORS_RESET);
  await clearCollector();
}

/**
 * resetA01Portal (the A08 portal lessons sign Erik and Anna in), then the devices (`a08_devices`, Task 9), the
 * desktop agent (while it runs), the hotel Wi-Fi's swap files and the agent's capture (F5), and the collector's
 * callbacks (the deserialization payload reports there).
 */
export async function resetA08Portal(): Promise<void> {
  await resetA01Portal();
  // The agent first (it waits for any check in progress), then its devices back to the seed, so no report of the old
  // state lands after the reset.
  if (await serviceRunning("agent")) await loopbackHook("agent", AGENT_RESET);
  await portalSql(`DO $$ BEGIN
  IF to_regclass('public.a08_devices') IS NOT NULL THEN
    UPDATE a08_devices SET version = '4.2.0', status = 'online', log = '', last_seen = NULL, check_requested = false;
  END IF;
END $$;`);
  const wifi = await compose("exec", "-T", "attacker", "sh", "-c", "rm -rf /tmp/wifi/swap/*; if [ -e /tmp/wifi/agent.log ]; then : > /tmp/wifi/agent.log; fi");
  if (wifi.code !== 0) throw new Error(`resetA08Portal: the Wi-Fi swap files or the agent's capture were not cleared: ${wifi.stderr}`);
  await clearCollector();
}

/**
 * The intranet's lesson folders and the Deploy page's build logs (`/tmp/deploy`), the vendor stand-in reset (its
 * public npm packages go) and the internal registry restarted (its storage is copied to tmpfs at start, so a
 * restart drops the uplink data it cached) and the builder restarted, each while it runs.
 */
export async function resetA08Intranet(): Promise<void> {
  await clearIntranetTmp();
  await compose("exec", "-T", "intranet", "rm", "-rf", "/tmp/deploy");
  if (await serviceRunning("vendors")) await loopbackHook("vendors", VENDORS_RESET);
  if (await serviceRunning("registry")) {
    const r = await compose("restart", "registry");
    if (r.code !== 0) throw new Error(`resetA08Intranet: the registry did not restart: ${r.stderr}`);
    await waitHealthy("registry", 90_000);
  }
  // As the presenter's intranet Reset does: nothing an earlier build left behind runs into the next test.
  if (await serviceRunning("builder")) {
    const r = await compose("restart", "builder");
    if (r.code !== 0) throw new Error(`resetA08Intranet: the builder did not restart: ${r.stderr}`);
    await waitHealthy("builder", 60_000);
  }
}

/** The build server's API (R6), on `build` only. */
export const BUILDER_URL = "http://10.70.0.10:4200";

/**
 * Asks the build server for a build of `mode` from inside `service`'s container, as the Deploy page does from the
 * intranet (R6: only `10.70.0.13` may). `status` is null when no connection was made (the service is not on `build`),
 * `body` the answer (the build's log). The intranet's client is PHP's; any other service's is Node's fetch.
 */
export async function buildFrom(service: string, mode: string): Promise<{ status: number | null; body: string }> {
  if (!(MODES as readonly string[]).includes(mode)) throw new Error(`buildFrom: ${mode} is not a mode`);
  const url = `${BUILDER_URL}/build/${mode}`;
  const body = JSON.stringify({ branch: "main" });
  const r =
    service === "intranet"
      ? await compose("exec", "-T", "intranet", "php", "-r", `$c=stream_context_create(["http"=>["method"=>"POST","timeout"=>70,"ignore_errors"=>true,"header"=>"Content-Type: application/json\\r\\n","content"=>${JSON.stringify(body)}]]); $r=@file_get_contents(${JSON.stringify(url)},false,$c); if($r===false){echo "FAILED";exit(0);} echo explode(" ",$http_response_header[0])[1],"\\n",$r;`)
      : await compose("exec", "-T", service, "node", "-e", `fetch(${JSON.stringify(url)},{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(body)},signal:AbortSignal.timeout(70000)}).then(async r=>console.log(r.status+"\\n"+await r.text()),()=>console.log("FAILED"))`);
  if (r.code !== 0) throw new Error(`buildFrom(${service}, ${mode}) did not run: ${r.stderr}`);
  if (r.stdout.trim() === "FAILED") return { status: null, body: "" };
  const nl = r.stdout.indexOf("\n");
  return { status: Number(r.stdout.slice(0, nl)), body: r.stdout.slice(nl + 1) };
}

// --- A04 (harness, Task 2) ---

/** Each A04 lesson's target, as the plan's lesson table and the lesson's front matter say. */
export const A04_TARGETS: Readonly<Record<string, "shop" | "portal" | "intranet">> = {
  "client-trusted-price": "shop",
  "negative-quantity": "shop",
  "coupon-stacking": "shop",
  "checkout-step-skip": "shop",
  "points-after-refund": "shop",
  "gift-card-race": "shop",
  "reset-host-poisoning": "portal",
};

/** An A04 lesson mode's base URL on its target's published port, **with** the trailing slash: `<origin>/v/<id>/<mode>/`. */
export function a04Base(id: string, mode: string): string {
  const target = A04_TARGETS[id];
  if (target === undefined) throw new Error(`a04Base: ${id} is not an A04 lesson`);
  return `${ORIGINS[target]}/v/${id}/${mode}/`;
}

/**
 * The A04 shop seeds (R2, R9) as targets/shop/db/init.sql writes them: Anna's gift card in each gift-card-race mode
 * (500 SEK; 949 in Naive, so its lesson's plain attempt leaves 500 for the two-session bypass) with its one history
 * line (the load, +balance), and the one coupon. resetA04Shop writes them back.
 */
export const A04_SHOP_SEED = {
  giftcard: { code: "GC-2611-7305", customer: "anna.berg", balances: { "gift-card-race/vulnerable": 500, "gift-card-race/naive": 949, "gift-card-race/fixed": 500 } },
  history: { at: "2026-11-26 10:00:00" },
  coupon: { id: 1, code: "WELCOME-300", amount: 300 },
} as const;

/** The shop's loopback-only screening hook: POST arms one declined screening, DELETE disarms it. */
export async function a04Screening(method: "POST" | "DELETE"): Promise<void> {
  const r = await compose("exec", "-T", "shop", "node", "-e", `fetch('http://127.0.0.1:3000/__test/a04/screening-fails',{method:'${method}'}).then(r=>r.text()).then(t=>process.exit(t==='ok'?0:1),()=>process.exit(1))`);
  if (r.code !== 0) throw new Error(`the shop's A04 screening hook (${method}) failed: ${r.stdout}${r.stderr}`);
}

/**
 * The A04 shop lessons' state: every order, order line, payment, applied coupon and store credit gone, the gift
 * cards, their history and the coupon back to the seed, the points-after-refund Club grants deleted (A02's
 * key-in-bundle grants stay), and no declined screening left armed.
 */
export async function resetA04Shop(): Promise<void> {
  const { giftcard, history, coupon } = A04_SHOP_SEED;
  const seeded = Object.entries(giftcard.balances);
  const cards = seeded.map(([s, n]) => `(${lit(s)}, ${lit(giftcard.code)}, ${lit(giftcard.customer)}, ${n})`).join(", ");
  const lines = seeded.map(([s, n]) => `(${lit(s)}, ${lit(giftcard.code)}, ${n}, NULL, ${lit(history.at)})`).join(", ");
  await shopSql(
    [
      "DELETE FROM nordvik_a04.a04_order_lines",
      "DELETE FROM nordvik_a04.a04_orders",
      "DELETE FROM nordvik_a04.a04_payments",
      "DELETE FROM nordvik_a04.a04_basket_coupons",
      "DELETE FROM nordvik_a04.a04_store_credit",
      "DELETE FROM nordvik_a04.a04_coupons",
      `INSERT INTO nordvik_a04.a04_coupons (id, code, amount) VALUES (${coupon.id}, ${lit(coupon.code)}, ${coupon.amount})`,
      "DELETE FROM nordvik_a04.a04_giftcards",
      `INSERT INTO nordvik_a04.a04_giftcards (scope, code, customer, balance) VALUES ${cards}`,
      "DELETE FROM nordvik_a04.a04_giftcard_history",
      `INSERT INTO nordvik_a04.a04_giftcard_history (scope, code, delta, order_id, at) VALUES ${lines}`,
    ].join("; "),
  );
  const grants = await clubShell("db.points_grants.deleteMany({ scope: /^points-after-refund\\// }).acknowledged");
  if (grants.code !== 0 || grants.stdout.trim() !== "true") throw new Error(`resetA04Shop: the Club grants were not deleted: ${grants.stdout}${grants.stderr}`);
  await a04Screening("DELETE");
}

/** resetA07Portal (customers back, every reset link gone), then the collector's log (the poisoned links land there). */
export async function resetA04Portal(): Promise<void> {
  await resetA07Portal();
  await clearCollector();
}

/**
 * Signs Anna in to an A04 shop lesson mode from the attacker box, as the lesson's one `curl -c` fence does (R14), and
 * keeps the session in `jar` (default `~/<mode>.jar`). Fails unless the sign-in answers 303.
 */
export async function shopJarSignIn(id: string, mode: string, jar = `~/${mode}.jar`): Promise<void> {
  if (A04_TARGETS[id] !== "shop") throw new Error(`shopJarSignIn: ${id} is not an A04 shop lesson`);
  if (!(MODES as readonly string[]).includes(mode)) throw new Error(`shopJarSignIn: ${mode} is not a mode`);
  if (!/^~\/[\w.-]+\.jar$/.test(jar)) throw new Error(`shopJarSignIn: ${jar} is not a jar in the home directory`);
  const r = await inAttacker(
    [`curl -s -o /dev/null -w '%{http_code}' -c ${jar} -d 'customer=anna.berg&secret=midsommar-pole-7' http://10.68.0.11:3000/v/${id}/${mode}/login`], // secret-scan:allow
    10_000,
  );
  if (r.code !== 0 || r.stdout.trim() !== "303") throw new Error(`shopJarSignIn(${id}, ${mode}) answered ${r.stdout.trim() || "nothing"}: ${r.stderr}`);
}

// --- A09 (harness, Task 2) ---

/** Each A09 lesson's target, as the plan's lesson table and the lesson's front matter say. */
export const A09_TARGETS: Readonly<Record<string, "shop" | "portal" | "intranet">> = {
  "attack-leaves-no-trace": "shop",
  "secrets-in-logs": "portal",
  "log-injection": "intranet",
  "brute-force-no-alert": "intranet",
  "logs-deleted-after-rce": "intranet",
  // CICD-SEC-10: Nordvik Git's Audit log is the same viewer at ops/logs under the lesson's mode (P-F7).
  "history-rewrite-unlogged": "intranet",
};

/** An A09 lesson mode's base URL on its target's published port, **with** the trailing slash: `<origin>/v/<id>/<mode>/`. */
export function a09Base(id: string, mode: string): string {
  const target = A09_TARGETS[id];
  if (target === undefined) throw new Error(`a09Base: ${id} is not an A09 lesson`);
  if (!(MODES as readonly string[]).includes(mode)) throw new Error(`a09Base: ${mode} is not a mode`);
  return `${ORIGINS[target]}/v/${id}/${mode}/`;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** The text of escaped HTML: the named entities both viewers write, and numeric references (PHP's `&#039;`). */
function htmlText(s: string): string {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_m, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (dec !== undefined) return String.fromCodePoint(Number(dec));
    if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
    return ENTITIES[name!.toLowerCase()]!;
  });
}

/**
 * Reads a Nordvik Ops · Logs page as the room sees it (R4): the lines of its one `pre.ops-lines`, HTML-decoded, with
 * `\r\n?` turned into `\n` as the browser's parser does (and a line break right after `<pre>` dropped, as there); the
 * alerts' time, title and detail; the notice when there is one. An empty log ("No log entries.") has no lines.
 */
export function parseOpsPage(html: string): OpsView {
  const pres = [...html.matchAll(/<pre class="ops-lines( ops-empty)?">([^<]*)<\/pre>/g)];
  if (pres.length !== 1) throw new Error(`parseOpsPage: ${pres.length} pre.ops-lines on the page`);
  const [, empty, raw] = pres[0]!;
  let text = htmlText(raw!).replace(/\r\n?/g, "\n");
  if (text.startsWith("\n")) text = text.slice(1);
  const lines = empty ? [] : text.split("\n");
  const alerts = [...html.matchAll(/<li class="ops-alert"><time>([^<]*)<\/time> <strong>([^<]*)<\/strong> <span>([^<]*)<\/span><\/li>/g)].map(([, time, title, detail]) => ({
    time: htmlText(time!),
    title: htmlText(title!),
    detail: htmlText(detail!),
  }));
  const notice = /<p class="ops-notice" role="status">([^<]*)<\/p>/.exec(html)?.[1];
  return notice === undefined ? { lines, alerts } : { lines, alerts, notice: htmlText(notice) };
}

/** A lesson mode's Nordvik Ops · Logs (`ops/logs`), read as the room sees it (parseOpsPage). Fails unless it answers 200. */
export async function opsLog(target: "shop" | "portal" | "intranet", id: string, mode: Mode): Promise<OpsView> {
  if (A09_TARGETS[id] !== target) throw new Error(`opsLog: ${id} is not an A09 lesson on the ${target}`);
  const page = await getPage(`${a09Base(id, mode)}ops/logs`);
  if (page.status !== 200) throw new Error(`opsLog(${target}, ${id}, ${mode}) answered ${page.status}`);
  return parseOpsPage(page.text);
}

/** The shop's and the portal's loopback-only A09 hook: empties the process's Nordvik Ops · Logs (every A09 scope). */
const A09_OPS_RESET = "http://127.0.0.1:3000/__test/a09/ops-log/reset";

/** The shop's users as seeded (the UNION lesson prints their hashes), then every A09 scope's lines and alerts emptied. */
export async function resetA09Shop(): Promise<void> {
  await restoreShopUsers();
  await loopbackHook("shop", A09_OPS_RESET);
}

/** resetA07Portal (customers, passwords and reset links back), then every A09 scope's lines and alerts emptied. */
export async function resetA09Portal(): Promise<void> {
  await resetA07Portal();
  await loopbackHook("portal", A09_OPS_RESET);
}

/** The log store's reset (R12, Task 7), answered on its loopback only. */
export const LOGSTORE_RESET = "http://127.0.0.1:4500/__reset";

/** clearIntranetTmp (the counters, the sessions and /tmp/ops), then the log store emptied while it runs (Task 7). */
export async function resetA09Intranet(): Promise<void> {
  await clearIntranetTmp();
  if ((await optionalResets(["intranet"])).includes("logstore")) await loopbackHook("logstore", LOGSTORE_RESET);
}

/**
 * A10:2025 transfer-without-rollback's seed as targets/shop/db/init.sql writes it: in each mode, Anna's store credit
 * (500 SEK, no last move) and her gift card at 0. resetTransferShop writes it back.
 */
export const TRANSFER_SHOP_SEED = {
  customer: "anna.berg",
  credit: 500,
  card: { code: "GC-3012-4471", balance: 0 },
  scopes: ["transfer-without-rollback/vulnerable", "transfer-without-rollback/naive", "transfer-without-rollback/fixed"],
} as const;

/** transfer-without-rollback's balances back to the seed, in every mode. */
export async function resetTransferShop(): Promise<void> {
  const { customer, credit, card, scopes } = TRANSFER_SHOP_SEED;
  const credits = scopes.map((s) => `(${lit(s)}, ${lit(customer)}, ${credit}, '')`).join(", ");
  const cards = scopes.map((s) => `(${lit(s)}, ${lit(card.code)}, ${lit(customer)}, ${card.balance})`).join(", ");
  await shopSql(
    [
      "DELETE FROM nordvik_2025.store_credit",
      `INSERT INTO nordvik_2025.store_credit (scope, customer, balance, memo) VALUES ${credits}`,
      "DELETE FROM nordvik_2025.giftcards",
      `INSERT INTO nordvik_2025.giftcards (scope, code, customer, balance) VALUES ${cards}`,
    ].join("; "),
  );
}

/**
 * LLM01:2025 review-summary-injection back to its seed in every mode: the customers' reviews deleted (the seeded four
 * have no customer) and every summary but the launch one, so "What buyers say" is the launch summary again.
 */
export async function resetReviewSummary(): Promise<void> {
  await shopSql(
    "DELETE FROM nordvik_ai.ai_reviews WHERE customer IS NOT NULL; DELETE FROM nordvik_ai.ai_summaries WHERE seed = FALSE",
  );
}

/**
 * API4:2023 sms-cost-amplification: every mode's codes, tries and requests deleted (the bill is the texted codes), and
 * Fjordtext's sending limit emptied (the vendor stand-in's loopback reset, which also puts the CDN and the public npm
 * stand-in back; a portal Reset no longer restarts vendors, Ruling CR-1).
 */
export async function resetSmsLesson(): Promise<void> {
  await portalSql(
    "DELETE FROM sms_tries WHERE scope LIKE 'sms-cost-amplification/%'; DELETE FROM sms_sends WHERE scope LIKE 'sms-cost-amplification/%'; DELETE FROM sms_asks WHERE scope LIKE 'sms-cost-amplification/%';",
  );
  if (await serviceRunning("vendors")) await loopbackHook("vendors", VENDORS_RESET);
}

/**
 * The mode's bill as Messaging costs counts it: this month's texted codes (the portal's receipts of Fjordtext's
 * "sent"), per customer name, most first.
 */
export async function smsBilled(mode: Mode): Promise<{ messages: number; customers: Array<{ name: string; messages: number }> }> {
  const out = await portalSql(
    `SELECT c.username, count(*) FROM sms_sends s JOIN customers c ON c.id = s.customer_id WHERE s.scope = 'sms-cost-amplification/${mode}' AND s.texted_at >= date_trunc('month', now()) GROUP BY c.username ORDER BY count(*) DESC, c.username;`,
  );
  const customers = out
    .trim()
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => {
      const [name, n] = l.split("|");
      return { name: name!, messages: Number(n) };
    });
  return { messages: customers.reduce((n, c) => n + c.messages, 0), customers };
}

/**
 * The CI/CD lab: Nordvik Git's loopback reset, every repository, pull request, pipeline, release and audit line back to
 * the seed (production back to main's seed site). Faster than the intranet's Reset, which restarts the forge; the
 * deploy tokens stay as they are (they are drawn once per forge start).
 */
export async function resetForge(): Promise<void> {
  const r = await compose("exec", "-T", "forge", "node", "-e", "fetch('http://127.0.0.1:3000/__reset',{method:'POST'}).then(r=>r.text()).then(t=>process.exit(t==='ok'?0:1),()=>process.exit(1))");
  if (r.code !== 0) throw new Error(`the forge's reset failed: ${r.stdout}${r.stderr}`);
}

/** A CI/CD lesson mode's deploy token, random per forge start (T3-R1), from the forge's loopback-only hook. */
export async function forgeDeployToken(lesson: string, mode: string): Promise<string> {
  const r = await compose("exec", "-T", "forge", "node", "-e", `fetch("http://127.0.0.1:3000/__test/deploy-token/${lesson}/${mode}").then(r=>r.text()).then(t=>process.stdout.write(t))`);
  if (!/^DEMO-DEPLOY-[A-Z0-9-]+-[0-9A-F]{16}-NOT-REAL$/.test(r.stdout)) throw new Error(`no deploy token for ${lesson}/${mode}: ${r.stdout}${r.stderr}`);
  return r.stdout;
}
