// VULNERABLE ON PURPOSE: A01 csrf-get
// The naive fix keeps the GET and refuses a request whose Referer is another origin's. But a request
// without a Referer goes through: the attacker's <img> with referrerpolicy="no-referrer" sends none.
import type { ModeFactory } from "../index.ts";
import { PORTAL_ORIGIN } from "../../settings.ts";
import { EINVOICE_MESSAGES, FIELD_EMAIL, einvoiceRouter } from "./einvoice.ts";

export const naive: ModeFactory = (deps) =>
  einvoiceRouter(deps, { form: "get" }, (router, e) => {
    router.get("/account/einvoice", async (req, res) => { // nosemgrep -- intentional demo vulnerability
      const user = e.signedIn(req, res);
      if (!user) return;
      const r = req.get("referer");
      const foreign = r && !r.startsWith(PORTAL_ORIGIN + "/"); // nosemgrep -- intentional demo vulnerability
      e.refererNote(req, foreign ? "refused" : "allowed");
      if (foreign) return e.refuse(req, res, user, 403, EINVOICE_MESSAGES.foreign);
      const email = await e.email(req, res, user, req.query[FIELD_EMAIL]);
      if (email === undefined) return;
      await e.save(req, res, user, email);
    });
  });
