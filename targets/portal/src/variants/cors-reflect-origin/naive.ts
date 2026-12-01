// VULNERABLE ON PURPOSE: A05 cors-reflect-origin
// The naive fix checks the origin on the preflight only ("CORS is the preflight"). A simple request, a GET without
// X-Requested-With, needs no preflight, and its answer still echoes any origin with credentials.
import type { ModeFactory } from "../index.ts";
import { TRUSTED, accountApiRouter } from "./account-api.ts";

export const naive: ModeFactory = (deps) =>
  accountApiRouter(deps, {
    preflight: (origin) => (origin && TRUSTED.includes(origin) ? origin : undefined),
    response: (origin) => origin, // nosemgrep -- intentional demo vulnerability
  });
