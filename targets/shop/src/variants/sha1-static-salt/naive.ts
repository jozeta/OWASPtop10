// VULNERABLE ON PURPOSE: A02 sha1-static-salt
// The naive fix moves to PBKDF2-HMAC-SHA1, a real password hash, but with 1000 rounds and the same salt for
// every row, stored as pbkdf2_sha1$1000$nordvik$<hex>. A SHA-1 cracker finds nothing, but 1000 rounds is
// far too few: John's pbkdf2-hmac-sha1 format cracks the same rows in seconds, and equal passwords still
// give equal rows.
import { pbkdf2Sync } from "node:crypto";
import type { PasswordScheme } from "../../a02/password-store.ts";
import type { ModeFactory } from "../index.ts";
import { passwordSignIn } from "../md5-unsalted/signin.ts";

const SALT = "nordvik"; // secret-scan:allow
const ROUNDS = 1000;
const derive = (password: string): string => pbkdf2Sync(password, SALT, ROUNDS, 20, "sha1").toString("hex"); // nosemgrep -- intentional demo vulnerability

export const scheme: PasswordScheme = {
  hash: async (password) => `pbkdf2_sha1$${ROUNDS}$${SALT}$${derive(password)}`,
  verify: async (password, stored) => stored === `pbkdf2_sha1$${ROUNDS}$${SALT}$${derive(password)}`, // nosemgrep -- intentional demo vulnerability
};

export const naive: ModeFactory = (deps) => passwordSignIn(deps, scheme);
