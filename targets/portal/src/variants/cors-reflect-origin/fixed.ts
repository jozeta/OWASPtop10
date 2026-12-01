// Fixed: one exact allowlist decides every answer, the preflight and the answer itself. Only the partner dashboard's
// origin, compared as a whole string, is named in Access-Control-Allow-Origin; any other origin gets no CORS header,
// so the browser keeps the answer from the page. Every answer says `Vary: Origin` (account-api.ts).
import type { ModeFactory } from "../index.ts";
import { TRUSTED, accountApiRouter } from "./account-api.ts";

const allowlisted = (origin: string | undefined) => (origin && TRUSTED.includes(origin) ? origin : undefined);

export const fixed: ModeFactory = (deps) =>
  accountApiRouter(deps, {
    preflight: allowlisted,
    response: allowlisted,
  });
