// VULNERABLE ON PURPOSE: A01 mass-assignment
// The naive fix refuses a body with a `role` key, then still writes every other key as a column. The
// helper writes the keys unquoted, and Postgres folds an unquoted identifier to lower case: `ROLE` is
// the column `role`, so `{"ROLE":"admin"}` gets through.
import type { ModeFactory } from "../index.ts";
import { profileRouter } from "./profile.ts";
import { updateColumns } from "./vulnerable.ts";

export const naive: ModeFactory = (deps) =>
  profileRouter(deps, async (d, user, body) => {
    if (Object.hasOwn(body, "role")) return { status: 400, error: "You can't change your role." }; // nosemgrep -- intentional demo vulnerability
    return updateColumns(d, user.id, body);
  });
