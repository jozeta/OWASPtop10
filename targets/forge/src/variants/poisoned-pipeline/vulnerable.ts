// VULNERABLE ON PURPOSE: CICD-SEC-4 poisoned-pipeline
// A pull request's build runs the pipeline file from the pull request's own commit, and every build gets the deploy
// token: whoever opens a pull request chooses the commands that run with it.
import { ALLOW, defineMode, refuse, sameSecret } from "../mode.ts";
import { deployToken } from "../../secrets.ts";
import { CONTRACTOR_RULES } from "./contractor.ts";

export const mode = defineMode({
  ...CONTRACTOR_RULES,
  pipelineFor: () => ({ from: "pushed" }), // nosemgrep -- intentional demo vulnerability
  secretsFor: () => ["DEPLOY_TOKEN"], // nosemgrep -- intentional demo vulnerability
  mayDeploy: (token, _ref, ctx) => (sameSecret(token, deployToken(ctx.lesson, ctx.mode)) ? ALLOW : refuse("This token can't deploy.")), // nosemgrep -- intentional demo vulnerability
});
