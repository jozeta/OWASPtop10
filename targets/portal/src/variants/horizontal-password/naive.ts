// VULNERABLE ON PURPOSE: A01 horizontal-password
// The naive fix asks for the current password, but checks it for the signed-in customer, and then
// still changes the password of the customer the hidden field names. Anna's own password, which she
// knows, unlocks Erik's account.
import type { ModeFactory } from "../index.ts";
import { PASSWORD_MESSAGES, currentMatches, passwordRouter, setPassword } from "./password.ts";

const UPDATE_SQL = "UPDATE customers SET password_hash = crypt($2, gen_salt('bf', 8)) WHERE username = $1 RETURNING id";

export const naive: ModeFactory = (deps) =>
  passwordRouter(
    deps,
    async (d, form, user) => {
      if (!form.current) return { ok: false, message: PASSWORD_MESSAGES.noCurrent };
      if (!(await currentMatches(d, user.username, form.current))) return { ok: false, message: PASSWORD_MESSAGES.wrongCurrent };
      return setPassword(d, UPDATE_SQL, [form.customer, form.secret]); // nosemgrep -- intentional demo vulnerability
    },
    { asksCurrent: true },
  );
