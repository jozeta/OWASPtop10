// Fixed: every form answers customers and strangers alike. The sign-in has one message for an unknown
// username and a wrong password (the default sign-in); the reset gives every address the neutral
// "If … is registered" answer and its code form (the default reset), and mails a code only to an
// address the portal holds.
import type { ModeFactory } from "../index.ts";
import { enumerationRouter } from "./enumeration.ts";

export const fixed: ModeFactory = (deps) => enumerationRouter(deps, {}).router;
