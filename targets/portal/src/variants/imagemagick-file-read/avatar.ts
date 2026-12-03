// The imagemagick-file-read lesson's pages (A06), the same code in every mode: Account → Profile picture. The
// customer uploads a PNG (a raw `image/png` PUT or POST to `api/avatar`, which the page's own uploader,
// /static/a06/avatar.js, sends too); the portal hands it to Nordvik's image service (the converter, CONVERTER_URL)
// for a 96×96 thumbnail and stores what comes back (`a06_avatars`, one row per customer and lesson mode). The Account
// page and `account/avatar.png` show it. `third-party-notices.txt` names the ImageMagick the image service runs, as
// the service itself reports it. Ordinary, safe code: the lesson's flaw is the ImageMagick each mode's converter runs
// (targets/converter/src/variants/imagemagick-file-read, the Fix diff), which can put a file it reads into the
// thumbnail this file stores and hands back.
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";
import { createPortal, scopeOf } from "../../account.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { Safe, html, portal } from "../../views.ts";
import type { PortalNav } from "../../views.ts";
import type { PortalDeps } from "../index.ts";
import { noticesText } from "../lodash-pollution/notices.ts";

/** At most 512 KiB per upload (the image service refuses more too). */
export const UPLOAD_LIMIT = 512 * 1024;
/** The most a stored thumbnail may be (the table's CHECK says the same). */
export const THUMBNAIL_LIMIT = 64 * 1024;

export const MESSAGES = {
  updated: "Profile picture updated.",
  notRunning: "The image service is not running.",
  signIn: "Sign in first.",
  notPng: "Send the picture as image/png.",
  tooLarge: "The image is larger than 512 KiB.",
  thumbnailTooLarge: "The picture could not be saved: image too large.",
  none: "No profile picture yet.",
  failed: "Something went wrong. Please try again.",
} as const;

export const SAVE_SQL = "INSERT INTO a06_avatars (scope, customer, png) VALUES ($1, $2, $3) ON CONFLICT (scope, customer) DO UPDATE SET png = EXCLUDED.png";
export const LOAD_SQL = "SELECT png FROM a06_avatars WHERE scope = $1 AND customer = $2";
const PROFILE_SQL = "SELECT full_name, email FROM customers WHERE id = $1";

const IMAGEMAGICK_LICENSE = `Licensed under the ImageMagick License (the "License"); you may not use this file except in
compliance with the License. You may obtain a copy of the License at

  https://imagemagick.org/script/license.php

Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an
"AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the
specific language governing permissions and limitations under the License.`;

/** The image service, from the portal's environment: `http://10.68.0.17:4100` in the stack. */
const converterUrl = (): string | undefined => process.env["CONVERTER_URL"];

/** An answer from the image service, or undefined when it can't be reached (stopped, or its profile is off). */
async function callConverter(path: string, init: RequestInit, ms: number): Promise<globalThis.Response | undefined> {
  const base = converterUrl();
  if (!base) return undefined;
  try {
    return await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(ms) });
  } catch {
    return undefined;
  }
}

const UPLOAD_SCRIPT = new Safe('<script src="/static/a06/avatar.js" defer></script>');

function accountPage(nav: PortalNav, profile: { full_name: string; email: string }, hasPicture: boolean): string {
  const picture = `${nav.base}/account/avatar.png`;
  return portal(
    "Account",
    nav,
    html`<div class="head-row"><h1>Your account</h1>
<form method="post" action="${nav.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
<section class="avatar-card" aria-labelledby="picture-heading">
<img class="avatar" data-avatar${hasPicture ? html` src="${picture}"` : ""} data-src="${picture}" alt="Your profile picture" width="96" height="96"${hasPicture ? "" : html` hidden`}>
<span class="avatar avatar-empty" data-avatar-empty aria-hidden="true"${hasPicture ? html` hidden` : ""}>${profile.full_name.slice(0, 1)}</span>
<div><h2 id="picture-heading">${profile.full_name}</h2><p class="muted">${profile.email}</p></div>
</section>
<form class="row-form avatar-form" data-avatar-form data-api="${nav.base}/api/avatar" autocomplete="off">
<label>Profile picture<input type="file" name="picture" accept="image/png" required></label>
<button type="submit">Upload</button>
</form>
<p class="muted small" data-avatar-status aria-live="polite">A PNG of at most 1024×1024 pixels and 512 KiB. It is shown at 96×96.</p>
${UPLOAD_SCRIPT}`,
  );
}

export function avatarRouter(deps: PortalDeps): Router {
  const scope = scopeOf(deps);
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  // Customers land on their account; the administrator in the back office.
  const p = createPortal(deps, { links: [{ href: "/account", label: "Account" }], loginNext: (_req, _next, landing) => (landing === "admin" ? landing : "account") });
  const router = express.Router();
  const text = (res: Response, status: number, body: string) => {
    res.status(status).type("text/plain").setHeader("cache-control", "no-store");
    res.send(`${body}\n`);
  };

  router.get("/third-party-notices.txt", async (_req, res) => {
    const answer = await callConverter(`/version/${deps.mode}`, {}, 2_000);
    const version = answer?.ok ? /^ImageMagick (\d+\.\d+\.\d+-\d+)$/m.exec(await answer.text())?.[1] : undefined;
    if (!version) return text(res, 503, MESSAGES.notRunning);
    text(res, 200, noticesText([{ name: "ImageMagick", version, license: "ImageMagick License", text: IMAGEMAGICK_LICENSE }]).trimEnd());
  });

  router.get("/account", async (req, res, next) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    try {
      const { rows } = await deps.db.query<{ full_name: string; email: string }>(PROFILE_SQL, [user.id]);
      traceSql(deps, LOAD_SQL, [scope, user.id]);
      const { rows: pictures } = await deps.db.query(LOAD_SQL, [scope, user.id]);
      p.send(res, accountPage(p.nav(req), rows[0] ?? { full_name: user.username, email: "" }, pictures.length > 0));
    } catch (err) {
      traceDbError(deps, err);
      next(err);
    }
  });

  router.get("/account/avatar.png", async (req, res, next) => {
    const user = p.admitted(req);
    if (!user) return text(res, 401, MESSAGES.signIn);
    try {
      const { rows } = await deps.db.query<{ png: Buffer }>(LOAD_SQL, [scope, user.id]);
      const png = rows[0]?.png;
      if (!png) return text(res, 404, MESSAGES.none);
      res.status(200).type("image/png").setHeader("cache-control", "no-store");
      res.setHeader("x-content-type-options", "nosniff");
      res.send(png);
    } catch (err) {
      traceDbError(deps, err);
      next(err);
    }
  });

  // The upload: the PNG's bytes as the body, nothing else (no form, no multipart).
  const raw = express.raw({ type: "image/png", limit: UPLOAD_LIMIT });
  const upload = async (req: Request, res: Response): Promise<void> => {
    const user = p.admitted(req);
    if (!user) return text(res, 401, MESSAGES.signIn);
    if (!req.is("image/png") || !Buffer.isBuffer(req.body)) return text(res, 415, MESSAGES.notPng);
    const png = req.body as Buffer;
    const answer = await callConverter(`/convert/${deps.mode}`, { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(png) }, 20_000);
    if (!answer) {
      note("avatar: the image service is not running");
      return text(res, 503, MESSAGES.notRunning);
    }
    if (!answer.ok) {
      // The service's own refusal ("That is not a PNG image.", "busy"): one short line of text, passed on.
      const why = (await answer.text()).split("\n")[0]!.slice(0, 200);
      note(`avatar: the image service refused a picture from ${user.username} (${answer.status} ${why})`);
      return text(res, answer.status >= 400 && answer.status < 600 ? answer.status : 502, why || MESSAGES.failed);
    }
    const thumbnail = Buffer.from(await answer.arrayBuffer());
    if (thumbnail.length > THUMBNAIL_LIMIT) return text(res, 413, MESSAGES.thumbnailTooLarge);
    try {
      traceSql(deps, SAVE_SQL, [scope, user.id, `<${thumbnail.length} bytes>`]);
      await deps.db.query(SAVE_SQL, [scope, user.id, thumbnail]);
    } catch (err) {
      traceDbError(deps, err);
      return text(res, 500, MESSAGES.failed);
    }
    note(`avatar: ${user.username} uploaded ${png.length} bytes; the thumbnail is ${thumbnail.length} bytes`);
    text(res, 200, MESSAGES.updated);
  };
  for (const method of ["put", "post"] as const) {
    router[method]("/api/avatar", raw, (req, res, next) => {
      upload(req, res).catch(next);
    });
  }
  // The raw parser's refusals (too large, a bad length): the portal's words, not express's page.
  router.use("/api/avatar", (err: { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (err.type === "entity.too.large") return text(res, 413, MESSAGES.tooLarge);
    if (err.status && err.status >= 400 && err.status < 500) return text(res, 400, MESSAGES.failed);
    next(err);
  });

  router.use(p.router);
  return router;
}
