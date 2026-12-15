// The CI secrets (ruling P-F1, lab plumbing): the forge holds every value and sends a build only the ones its mode's
// `secretsFor` names, with the run; the build server keeps none, so no build step can read a table of them. One set per
// lesson and mode, so a token leaked in one mode deploys nothing in another. Every value is an obviously fake lab
// value. The forge's source is in no repository it serves and no archive it makes.

/** The release job's deploy token of one lesson's mode (the deploy API's Bearer token, S-4). */
export function deployToken(lesson: string, mode: string): string {
  return `DEMO-DEPLOY-${lesson.toUpperCase()}-${mode.toUpperCase()}-NOT-REAL`; // secret-scan:allow -- a fake lab token
}

/** Every CI secret of one lesson's mode, by name. */
export function ciSecrets(lesson: string, mode: string): Record<string, string> {
  return { DEPLOY_TOKEN: deployToken(lesson, mode) };
}
