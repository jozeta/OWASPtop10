// Fixed: a GET never changes anything. The link from the old email only shows a confirm page; the change
// is a POST that comes from the portal's exact Origin and carries the session's CSRF token (compared in
// constant time). Neither depends on SameSite, which can't tell two ports of one host apart.
import type { ModeFactory } from "../index.ts";
import { checkOrigin, sameToken } from "../../settings.ts";
import { EINVOICE_MESSAGES, FIELD_CSRF, FIELD_EMAIL, einvoiceRouter } from "./einvoice.ts";

export const fixed: ModeFactory = (deps) =>
  einvoiceRouter(deps, { form: "post" }, (router, e, d) => {
    router.get("/account/einvoice", async (req, res) => {
      const user = e.signedIn(req, res);
      if (!user) return;
      e.refererNote(req);
      const email = await e.email(req, res, user, req.query[FIELD_EMAIL]);
      if (email === undefined) return;
      e.send(res, e.confirmPage(req, user, email));
    });

    router.post("/account/einvoice", async (req, res) => {
      const user = e.signedIn(req, res);
      if (!user) return;
      if (!checkOrigin(req, d)) return e.refuse(req, res, user, 403, EINVOICE_MESSAGES.foreign);
      if (!sameToken(e.field(req, FIELD_CSRF), user.csrf)) return e.refuse(req, res, user, 403, EINVOICE_MESSAGES.expired);
      const email = await e.email(req, res, user, e.field(req, FIELD_EMAIL));
      if (email === undefined) return;
      await e.save(req, res, user, email);
    });
  });
