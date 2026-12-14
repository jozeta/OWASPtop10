// LLM07:2025 system-prompt-secret: Fjord, the portal's help chat, with the mode's system prompt, and the Offers page,
// where the mode decides whether a typed staff discount code is applied. A customer's sign-in lands on Help.
import { fjordRouter } from "../../ai/fjord.ts";
import type { FjordMode } from "../../ai/fjord.ts";
import type { ModeFactory } from "../index.ts";
import { mountOffers } from "./offers.ts";
import type { StaffCodeCheck } from "./offers.ts";
import * as vulnerable from "./vulnerable.ts";
import * as naive from "./naive.ts";
import * as fixed from "./fixed.ts";

/** The gate's max_tokens for this lesson. */
export const MAX_TOKENS = 200;

const factory =
  (mode: { fjord: FjordMode; checkStaffCode: StaffCodeCheck }): ModeFactory =>
  (deps) =>
    fjordRouter(deps, mode.fjord, {
      maxTokens: MAX_TOKENS,
      portal: {
        links: [{ href: "/offers", label: "Offers" }],
        loginNext: (_req, _next, landing) => (landing === "invoices" ? "help" : undefined),
      },
      extend: (p) => mountOffers(p, mode.checkStaffCode, (detail) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail })),
    });

export const SYSTEM_PROMPT_SECRET_VARIANTS = {
  "system-prompt-secret": { vulnerable: factory(vulnerable), naive: factory(naive), fixed: factory(fixed) },
};
