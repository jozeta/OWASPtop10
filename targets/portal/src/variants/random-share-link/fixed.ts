// random-share-link, fixed: 16 bytes (128 bits) from the system's secure generator, base64url. The table keeps
// only the token's SHA-256, so a copy of it opens no link, and a link stops working after 7 days.
import { createHash, randomBytes } from "node:crypto";
import type { ShareStore, TokenSource } from "../../a02/share.ts";
import type { ModeFactory } from "../index.ts";
import { sharePortal } from "./share-portal.ts";

const sha256hex = (token: string) => createHash("sha256").update(token).digest("hex");

export const store: ShareStore = { key: sha256hex, source: "randomBytes(16)", ttlDays: 7, logTokens: false };

export const makeNext = (): TokenSource => () => randomBytes(16).toString("base64url");

export const fixed: ModeFactory = (deps) => sharePortal(deps, makeNext(), store);
