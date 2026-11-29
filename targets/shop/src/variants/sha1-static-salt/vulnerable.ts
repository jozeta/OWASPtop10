// VULNERABLE ON PURPOSE: A02 sha1-static-salt
// The shop stores sha1("nordvik" + password): one fast hash and one salt for every row. Equal passwords give
// equal hashes (Maja's and the stock room's rows match), and a thief who knows one customer's password can
// find the salt, because the salt is the same for everyone.
import { createHash } from "node:crypto";
import type { PasswordScheme } from "../../a02/password-store.ts";
import type { ModeFactory } from "../index.ts";
import { passwordSignIn } from "../md5-unsalted/signin.ts";

const SALT = "nordvik"; // secret-scan:allow
const sha1hex = (text: string): string => createHash("sha1").update(text).digest("hex"); // nosemgrep -- intentional demo vulnerability

export const scheme: PasswordScheme = {
  hash: async (password) => sha1hex(SALT + password),
  verify: async (password, stored) => sha1hex(SALT + password) === stored, // nosemgrep -- intentional demo vulnerability
};

export const vulnerable: ModeFactory = (deps) => passwordSignIn(deps, scheme);
