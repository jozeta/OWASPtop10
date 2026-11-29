// VULNERABLE ON PURPOSE: A02 md5-unsalted
// The shop stores md5(password): one fast hash, no salt. Equal passwords give equal hashes (Maja's and the
// stock room's rows match), and a stolen table cracks with a wordlist in a second.
import { createHash } from "node:crypto";
import type { PasswordScheme } from "../../a02/password-store.ts";
import type { ModeFactory } from "../index.ts";
import { passwordSignIn } from "./signin.ts";

const md5hex = (text: string): string => createHash("md5").update(text).digest("hex"); // nosemgrep -- intentional demo vulnerability

export const scheme: PasswordScheme = {
  hash: async (password) => md5hex(password),
  verify: async (password, stored) => md5hex(password) === stored, // nosemgrep -- intentional demo vulnerability
};

export const vulnerable: ModeFactory = (deps) => passwordSignIn(deps, scheme);
