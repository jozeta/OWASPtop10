// VULNERABLE ON PURPOSE: A01 horizontal-password
// The password form posts the new password with a hidden `customer` field, and the server changes the
// password of whoever that field names. It never asks for the current password: any signed-in
// customer sets anyone's password by editing one field.
import type { ModeFactory } from "../index.ts";
import { passwordRouter, setPassword } from "./password.ts";

const UPDATE_SQL = "UPDATE customers SET password_hash = crypt($2, gen_salt('bf', 8)) WHERE username = $1 RETURNING id";

export const vulnerable: ModeFactory = (deps) =>
  passwordRouter(
    deps,
    (d, form) => setPassword(d, UPDATE_SQL, [form.customer, form.secret]), // nosemgrep -- intentional demo vulnerability
    { asksCurrent: false },
  );
