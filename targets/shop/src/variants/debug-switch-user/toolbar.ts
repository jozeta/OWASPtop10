// The shop's developer toolbar (A05 debug-switch-user): the strip under every page, the profiler at `_debug/` and
// the switch-user listener (`?_switch_user=<customer name>` on any address, `_exit` to go back). Ordinary, safe
// plumbing: constant SQL with bound parameters, escaped views. What is switched on, and who may switch, is the
// mode file's DebugPolicy; that is where the lesson's flaw lives.
import { performance } from "node:perf_hooks";
import type { Request, Response, Router } from "express";
import { setSessionCookie, tokenOf } from "../../session.ts";
import type { SessionUser } from "../../session.ts";
import type { StorefrontContext, StorefrontOptions } from "../../storefront.ts";
import { html, noticePage, page } from "../../views.ts";
import type { Safe, ShopNav } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

export type DebugPolicy = {
  /** The strip under every page and the profiler at `_debug/`. */
  toolbar: boolean;
  /**
   * May this signed-in user switch to another one? `false`: the feature is off, and any `_switch_user` (`_exit`
   * included) means nothing: the request goes on as if the parameter were not there, whoever asks, and the session
   * is untouched.
   */
  canSwitch: false | ((actor: { username: string; role: string }) => boolean);
};

export const SWITCH_PARAM = "_switch_user";
export const SWITCH_EXIT = "_exit";
const USER_SQL = "SELECT id, username, role FROM users WHERE username = ?";
const VERSION_SQL = "SELECT VERSION() AS version";
const USERS_SQL = "SELECT username, role FROM users ORDER BY id LIMIT 8";
const NAME_MAX = 64;

type Row = { id: number; username: string; role: string };

export function debugToolbar(deps: ShopDeps, policy: DebugPolicy): Pick<StorefrontOptions, "extend" | "afterMain"> {
  const base = `/v/${deps.variant}/${deps.mode}`;
  const started = new WeakMap<Request, number>();
  const trace = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "session", detail });
  const elapsed = (req: Request) => Math.max(1, Math.round(performance.now() - (started.get(req) ?? performance.now())));
  const landing = (user: { role: string }) => `${base}/${user.role === "admin" ? "admin" : "account"}`;

  const strip = (req: Request): Safe | undefined =>
    policy.toolbar
      ? html`<aside class="dev-toolbar" aria-label="Developer toolbar">Dev toolbar · ${req.res?.statusCode ?? 200} · ${elapsed(req)} ms · Switch user: on · <a href="${base}/_debug/">Profiler</a></aside>`
      : undefined;

  function extend(router: Router, ctx: StorefrontContext): void {
    const navOf = (req: Request): ShopNav => ({ base, user: ctx.userOf(req)?.username, afterMain: strip(req) });
    const notice = (req: Request, res: Response, status: number, title: string, message: string) =>
      res.status(status).type("html").setHeader("cache-control", "no-store").send(noticePage(navOf(req), title, message));

    /** A new session as `user`, on the mode's path; the old one ends. */
    const become = (req: Request, res: Response, user: SessionUser) => {
      ctx.sessions.destroy(tokenOf(req));
      setSessionCookie(res, ctx.cookiePath, ctx.sessions.create(user));
      res.redirect(303, landing(user));
    };

    async function switchUser(req: Request, res: Response, next: () => void): Promise<void> {
      const actor = ctx.sessions.get(tokenOf(req));
      const wanted = req.query[SWITCH_PARAM];
      const name = typeof wanted === "string" ? wanted.slice(0, NAME_MAX) : "";
      const canSwitch = policy.canSwitch;
      if (canSwitch === false) {
        // No listener in production: the request goes on to the page it names, as with any unknown parameter.
        trace(`switch user: ${actor?.username ?? "anonymous"} → ${name} refused (switching is off)`);
        next();
        return;
      }
      if (!actor) {
        res.redirect(303, `${base}/login`);
        return;
      }
      if (wanted === SWITCH_EXIT) {
        const from = actor.switchedFrom;
        if (!from) {
          res.redirect(303, landing(actor));
          return;
        }
        trace(`switch user: ${actor.username} → ${from.username} (exit)`);
        become(req, res, from);
        return;
      }
      if (!canSwitch(actor)) {
        trace(`switch user: ${actor.username} → ${name} refused (admins only)`);
        notice(req, res, 403, "Access denied", "You may not switch to another user.");
        return;
      }
      const [rows] = typeof wanted === "string" && wanted.length <= NAME_MAX ? await deps.db.execute(USER_SQL, [wanted]) : [[]];
      const target = (rows as Row[])[0];
      if (!target) {
        notice(req, res, 404, "Not found", "No such user.");
        return;
      }
      trace(`switch user: ${actor.username} → ${target.username} (allowed: ${actor.role === "admin" ? "admin" : "any signed-in user"})`);
      const original = actor.switchedFrom ?? { id: actor.id, username: actor.username, role: actor.role };
      become(req, res, { id: target.id, username: target.username, role: target.role, switchedFrom: original });
    }

    router.use((req, _res, next) => {
      started.set(req, performance.now());
      next();
    });
    // The listener is not part of the toolbar: it runs on every GET of the mode, toolbar or not.
    router.use((req, res, next) => {
      if (req.method !== "GET" || req.query[SWITCH_PARAM] === undefined) {
        next();
        return;
      }
      switchUser(req, res, next).catch(next);
    });
    router.get("/_debug/", async (req, res, next) => {
      // Without the toolbar there is no profiler: the shop's 404, as for any address it does not have.
      if (!policy.toolbar) {
        next();
        return;
      }
      const [[server]] = (await deps.db.query(VERSION_SQL)) as unknown as [Array<{ version: string }>];
      const [users] = (await deps.db.query(USERS_SQL)) as unknown as [Array<{ username: string; role: string }>];
      const user = ctx.userOf(req);
      res.type("html").setHeader("cache-control", "no-store").send(
        profilerPage({
          path: `${req.baseUrl}${req.path}`,
          ms: elapsed(req),
          user: user ? `${user.username} (${user.role})` : "anonymous",
          server: server?.version ?? "",
          queries: [VERSION_SQL, USERS_SQL],
          users,
        }),
      );
    });
  }

  return { extend, afterMain: strip };
}

/** The profiler: the request, its queries, the security settings and the users, in four compact panels. */
export const profilerPage = (p: { path: string; ms: number; user: string; server: string; queries: string[]; users: Array<{ username: string; role: string }> }): string =>
  page(
    "Profiler",
    html`<header class="bar dev-bar"><span class="brand">Nordvik</span><span class="tagline">Profiler</span></header>
<main class="profiler">
<section class="dev-panel"><h2>Request</h2><p class="dev-line"><code>GET ${p.path}</code></p><p class="dev-line">200 · ${p.ms} ms</p><p class="dev-line">User: ${p.user}</p></section>
<section class="dev-panel"><h2>Database</h2><p class="dev-line">MySQL ${p.server} · ${p.queries.length} queries</p>${p.queries.map((q) => html`<p class="dev-line"><code>${q}</code></p>`)}</section>
<section class="dev-panel"><h2>Security</h2><p class="dev-line dev-wrap">Switch user: on, for any signed-in user. Add ?${SWITCH_PARAM}=&lt;customer name&gt; to any address.</p></section>
<section class="dev-panel"><h2>Users</h2><ul class="dev-users">${p.users.map((u) => html`<li>${u.username} <span class="role">${u.role}</span></li>`)}</ul></section>
</main>`,
  );
