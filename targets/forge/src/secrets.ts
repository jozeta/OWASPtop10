// The CI secrets (ruling P-F1, lab plumbing): the forge holds every value and sends a build only the ones its mode's
// `secretsFor` names, with the run; the build server keeps none, so no build step can read a table of them. One set per
// lesson and mode, each with a random part drawn when the forge starts (T3-R1), so a token leaked in one mode says
// nothing about another's: Fixed's is never Vulnerable's with the mode's name swapped. The values live only in the
// forge's memory; a restart (Reset) draws new ones. The stack tests read them through the loopback face's hook.
import { randomBytes } from "node:crypto";

const tokens = new Map<string, string>();

/** The release job's deploy token of one lesson's mode (the deploy API's Bearer token, S-4), fixed for the process's life. */
export function deployToken(lesson: string, mode: string): string {
  const key = `${lesson}/${mode}`;
  let token = tokens.get(key);
  if (token === undefined) {
    const random = randomBytes(8).toString("hex").toUpperCase();
    token = `DEMO-DEPLOY-${lesson.toUpperCase()}-${mode.toUpperCase()}-${random}-NOT-REAL`; // secret-scan:allow -- a fake lab token's template
    tokens.set(key, token);
  }
  return token;
}

/** Every CI secret of one lesson's mode, by name. */
export function ciSecrets(lesson: string, mode: string): Record<string, string> {
  return { DEPLOY_TOKEN: deployToken(lesson, mode) };
}
