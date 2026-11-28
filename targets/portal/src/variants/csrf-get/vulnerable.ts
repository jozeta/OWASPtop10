// VULNERABLE ON PURPOSE: A01 csrf-get
// The e-invoice address changes on a GET (`account/einvoice?email=…`), the link from the old
// confirmation email. Any page Erik opens while signed in can send that request with an <img>, and his
// SameSite=Lax session cookie goes with it: the attacker's page on another port is the same site.
import type { ModeFactory } from "../index.ts";
import { FIELD_EMAIL, einvoiceRouter } from "./einvoice.ts";

export const vulnerable: ModeFactory = (deps) =>
  einvoiceRouter(deps, { form: "get" }, (router, e) => {
    router.get("/account/einvoice", async (req, res) => { // nosemgrep -- intentional demo vulnerability
      const user = e.signedIn(req, res);
      if (!user) return;
      e.refererNote(req);
      const email = await e.email(req, res, user, req.query[FIELD_EMAIL]);
      if (email === undefined) return;
      await e.save(req, res, user, email); // nosemgrep -- intentional demo vulnerability
    });
  });
