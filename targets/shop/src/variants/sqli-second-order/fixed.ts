// Fixed: every query binds its values, whatever their origin. The hostile name is stored as
// text, and the password is updated by the session's user id, not by a name read back.
import type { ModeFactory } from "../index.ts";
import { secondOrderRouter } from "./flow.ts";
import type { SecondOrder } from "./flow.ts";

const SQL = "UPDATE users SET password_hash = MD5(?) WHERE id = ?";

const impl: SecondOrder = {
  acceptUsername: () => undefined,
  async changePassword(db, user, secret, deps) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: `${SQL}\n-- params: ${JSON.stringify(["…", user.id])}` });
    await db.execute(SQL, [secret, user.id]);
  },
};

export const fixed: ModeFactory = (deps) => secondOrderRouter(deps, impl);
