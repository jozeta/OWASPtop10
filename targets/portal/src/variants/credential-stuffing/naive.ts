// VULNERABLE ON PURPOSE: A07 credential-stuffing
// The naive fix puts a one-time token in the sign-in form "to stop bots": a post without a fresh token
// is refused, so hydra, which posts blindly, finds nothing. But the form hands a token to anyone who
// loads it, so a loop that loads the form before each post replays the leaked list as before.
import { field, passwordSignIn } from "../../account.ts";
import { html } from "../../views.ts";
import type { ModeFactory } from "../index.ts";
import { createFormTokens, note, stuffingRouter } from "./stuffing.ts";

export const naive: ModeFactory = (deps) => {
  const tokens = createFormTokens();
  return stuffingRouter(deps, {
    loginFields: () => html`<input type="hidden" name="form_token" value="${tokens.issue()}">`,
    signIn: async (req, res, kit) => {
      if (!tokens.take(field(req, "form_token"))) { // nosemgrep -- intentional demo vulnerability
        note(kit, `sign-in refused: no fresh form token (${kit.username})`);
        return kit.refuse("Your sign-in form has expired. Open the sign-in page and try again.", { form: false });
      }
      return passwordSignIn(req, res, kit);
    },
  }).router;
};
