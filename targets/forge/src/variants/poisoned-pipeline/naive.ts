// VULNERABLE ON PURPOSE: CICD-SEC-4 poisoned-pipeline
// Every build runs main's pipeline file, so a pull request can't change its steps; but a step runs the pull request's
// own code (npm test runs its package.json's test script), and every build still gets the deploy token.
import { ALLOW, defineMode, refuse, sameSecret } from "../mode.ts";
import { deployToken } from "../../secrets.ts";
import { CONTRACTOR_RULES } from "./contractor.ts";

export const mode = defineMode({
  ...CONTRACTOR_RULES,
  pipelineFor: () => ({ from: "main" }),
  secretsFor: () => ["DEPLOY_TOKEN"], // nosemgrep -- intentional demo vulnerability
  mayDeploy: (token, _ref, ctx) => (sameSecret(token, deployToken(ctx.lesson, ctx.mode)) ? ALLOW : refuse("This token can't deploy.")), // nosemgrep -- intentional demo vulnerability
});
