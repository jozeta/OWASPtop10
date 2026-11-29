// VULNERABLE ON PURPOSE: A02 md5-unsalted
// The naive fix adds a random salt per user, stored as <salt>$<hash>. Equal passwords now differ and a
// plain MD5 cracker finds nothing, but md5(salt + password) is still one fast hash: the same wordlist
// cracks each row with the salt it sits beside.
import { createHash, randomBytes } from "node:crypto";
import type { PasswordScheme } from "../../a02/password-store.ts";
import type { ModeFactory } from "../index.ts";
import { passwordSignIn } from "./signin.ts";

const md5hex = (text: string): string => createHash("md5").update(text).digest("hex"); // nosemgrep -- intentional demo vulnerability

export const scheme: PasswordScheme = {
  hash: async (password) => {
    const salt = randomBytes(8).toString("hex");
    return `${salt}$${md5hex(salt + password)}`;
  },
  verify: async (password, stored) => {
    const [salt = "", hash = ""] = stored.split("$");
    return md5hex(salt + password) === hash; // nosemgrep -- intentional demo vulnerability
  },
};

export const naive: ModeFactory = (deps) => passwordSignIn(deps, scheme);
