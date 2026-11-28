// Fixed: the customer whose password changes is the session's, never a request field. The hidden
// `customer` field is ignored, the current password is checked for the signed-in customer, and the
// UPDATE is keyed on the session's customer id.
import type { ModeFactory } from "../index.ts";
import { PASSWORD_MESSAGES, currentMatches, passwordRouter, setPassword } from "./password.ts";

const UPDATE_SQL = "UPDATE customers SET password_hash = crypt($2, gen_salt('bf', 8)) WHERE id = $1 RETURNING id";

export const fixed: ModeFactory = (deps) =>
  passwordRouter(
    deps,
    async (d, form, user) => {
      if (!form.current) return { ok: false, message: PASSWORD_MESSAGES.noCurrent };
      if (!(await currentMatches(d, user.username, form.current))) return { ok: false, message: PASSWORD_MESSAGES.wrongCurrent };
      return setPassword(d, UPDATE_SQL, [user.id, form.secret]);
    },
    { asksCurrent: true },
  );
