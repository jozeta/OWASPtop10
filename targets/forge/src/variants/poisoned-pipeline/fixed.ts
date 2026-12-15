// CICD-SEC-4 poisoned-pipeline, fixed: every build runs main's pipeline file, and only a build of main gets the deploy
// token. A pull request's build still runs the pull request's code, with no secret to read; the deploy API takes the
// token for main only.
import { ALLOW, defineMode, refuse, sameSecret } from "../mode.ts";
import { deployToken } from "../../secrets.ts";
import { CONTRACTOR_RULES, MAIN } from "./contractor.ts";

export const mode = defineMode({
  ...CONTRACTOR_RULES,
  pipelineFor: () => ({ from: "main" }),
  secretsFor: (event) => (event.ref === MAIN ? ["DEPLOY_TOKEN"] : []),
  mayDeploy: (token, ref, ctx) => {
    if (!sameSecret(token, deployToken(ctx.lesson, ctx.mode))) return refuse("This token can't deploy.");
    return ref === MAIN ? ALLOW : refuse("This token deploys main only.");
  },
});
