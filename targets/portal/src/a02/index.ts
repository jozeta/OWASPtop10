// The A02 (Cryptographic Failures) lessons on the portal: the cleartext sign-in, the preferences cookie,
// the two JWT lessons, the share links and the token in the browser. Each variant builds its modes from
// this folder's plumbing (token-api, prefs, share, app-page, help) and its own mode files; they are
// added here as their lessons land (Tasks 6 and 9 to 14).
import type { RequestHandler } from "express";
import type { Mode } from "../../../../packages/trace/src/types.ts";
import { transportGuard } from "../variants/cleartext-login/transport.ts";
import { fixed as cleartextFixed, policy as cleartextFixedPolicy } from "../variants/cleartext-login/fixed.ts";
import { naive as cleartextNaive } from "../variants/cleartext-login/naive.ts";
import { vulnerable as cleartextVulnerable } from "../variants/cleartext-login/vulnerable.ts";
import { fixed as ecbFixed } from "../variants/ecb-prefs-cookie/fixed.ts";
import { naive as ecbNaive } from "../variants/ecb-prefs-cookie/naive.ts";
import { vulnerable as ecbVulnerable } from "../variants/ecb-prefs-cookie/vulnerable.ts";
import { fixed as jwtNoneFixed } from "../variants/jwt-alg-none/fixed.ts";
import { naive as jwtNoneNaive } from "../variants/jwt-alg-none/naive.ts";
import { vulnerable as jwtNoneVulnerable } from "../variants/jwt-alg-none/vulnerable.ts";
import { fixed as jwtSecretFixed } from "../variants/jwt-weak-secret/fixed.ts";
import { naive as jwtSecretNaive } from "../variants/jwt-weak-secret/naive.ts";
import { vulnerable as jwtSecretVulnerable } from "../variants/jwt-weak-secret/vulnerable.ts";
import { fixed as shareFixed } from "../variants/random-share-link/fixed.ts";
import { naive as shareNaive } from "../variants/random-share-link/naive.ts";
import { vulnerable as shareVulnerable } from "../variants/random-share-link/vulnerable.ts";
import { fixed as storageFixed } from "../variants/token-in-localstorage/fixed.ts";
import { naive as storageNaive } from "../variants/token-in-localstorage/naive.ts";
import { vulnerable as storageVulnerable } from "../variants/token-in-localstorage/vulnerable.ts";
import type { ModeFactory } from "../variants/index.ts";

export const A02_VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "cleartext-login": { vulnerable: cleartextVulnerable, naive: cleartextNaive, fixed: cleartextFixed },
  "ecb-prefs-cookie": { vulnerable: ecbVulnerable, naive: ecbNaive, fixed: ecbFixed },
  "jwt-alg-none": { vulnerable: jwtNoneVulnerable, naive: jwtNoneNaive, fixed: jwtNoneFixed },
  "jwt-weak-secret": { vulnerable: jwtSecretVulnerable, naive: jwtSecretNaive, fixed: jwtSecretFixed },
  "random-share-link": { vulnerable: shareVulnerable, naive: shareNaive, fixed: shareFixed },
  "token-in-localstorage": { vulnerable: storageVulnerable, naive: storageNaive, fixed: storageFixed },
};

/**
 * Guards mounted before the portal reads any request body (server.ts): a request one of them turns away
 * (a plain HTTP POST to the Fixed cleartext-login) is answered without its body being read.
 */
export const A02_BEFORE_BODY: Array<{ path: string; guard: RequestHandler }> = [
  { path: "/v/cleartext-login/fixed", guard: transportGuard(cleartextFixedPolicy) },
];
