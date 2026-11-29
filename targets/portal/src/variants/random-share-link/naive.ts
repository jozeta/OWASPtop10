// VULNERABLE ON PURPOSE: A02 random-share-link
// Share tokens come from the system's secure generator, but only 2 bytes of it ("short enough for the
// accountant to type"): 65 536 possible links, and a wordlist of all of them finds every one in under a minute.
import { randomBytes } from "node:crypto";
import type { ShareStore, TokenSource } from "../../a02/share.ts";
import type { ModeFactory } from "../index.ts";
import { sharePortal } from "./share-portal.ts";

export const store: ShareStore = { key: (t) => t, source: "randomBytes(2)" };

export const makeNext = (): TokenSource => () => randomBytes(2).toString("hex"); // nosemgrep -- intentional demo vulnerability

export const naive: ModeFactory = (deps) => sharePortal(deps, makeNext(), store);
