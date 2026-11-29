// VULNERABLE ON PURPOSE: A02 random-share-link
// Share tokens come from Math.random(), V8's xorshift128+: fast, but not a cryptographic generator. Every token
// shows 53 bits of its state, so five of anyone's own links give the state away, and with it the next links.
import vm from "node:vm";
import type { ShareStore, TokenSource } from "../../a02/share.ts";
import type { ModeFactory } from "../index.ts";
import { sharePortal } from "./share-portal.ts";

export const store: ShareStore = { key: (t) => t, source: "Math.random()" };

// Its own V8 context, made at start: that Math.random() state serves the share links and nothing else.
export const makeNext = (): TokenSource => vm.runInNewContext("() => Math.random().toString(16).slice(2)") as TokenSource; // nosemgrep -- intentional demo vulnerability

export const vulnerable: ModeFactory = (deps) => sharePortal(deps, makeNext(), store);
