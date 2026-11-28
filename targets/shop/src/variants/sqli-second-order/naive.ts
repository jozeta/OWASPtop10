// VULNERABLE ON PURPOSE: A03 sqli-second-order
// A blocklist at sign-up (`--`, `#`, `/*`), but the stored name still reaches the UPDATE by string
// concatenation: a quote and an OR condition need no comment characters.
import type { ModeFactory } from "../index.ts";
import { secondOrderRouter } from "./flow.ts";
import type { SecondOrder } from "./flow.ts";
import { impl as vulnerableImpl } from "./vulnerable.ts";

const forbidden = (s: string) => s.includes("--") || s.includes("#") || s.includes("/*");

const impl: SecondOrder = {
  acceptUsername: (name) => (forbidden(name) ? "Usernames can't contain --, # or /*." : undefined),
  changePassword: vulnerableImpl.changePassword,
};

export const naive: ModeFactory = (deps) => secondOrderRouter(deps, impl);
