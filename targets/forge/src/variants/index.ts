// The forge's lesson policies (rulings S-3, P-F4). Each CI/CD lesson's mode file, in variants/<lesson>/, is one
// ForgeMode: everything the lesson teaches is decided there (who signs in, which ref a push may change, which pipeline
// file runs, which secrets a build gets, whether a build deploys, who may call the deploy API, what the audit log
// records). The plumbing that asks it (the git bridge, the pull requests, the pipelines, the audit store) is the same
// in every mode and outside the Fix diff.
import type { ForgeMode, Mode } from "./mode.ts";
import { isMode } from "./mode.ts";
import { SELFTEST } from "./forge-selftest/index.ts";
import { POISONED_PIPELINE } from "./poisoned-pipeline/index.ts";
import { RELEASE_TAG_BYPASS } from "./release-tag-bypass/index.ts";
import { STALE_CONTRACTOR_TOKEN } from "./stale-contractor-token/index.ts";
import { HISTORY_REWRITE_UNLOGGED } from "./history-rewrite-unlogged/index.ts";

export * from "./mode.ts";

/**
 * The forge's lessons, by id, each with its three modes. `forge-selftest` (P-F15) is the stack tests' own: no lesson
 * content names it, so it is in no catalog; the lessons follow it.
 */
export const FORGE_VARIANTS: Readonly<Record<string, Readonly<Record<Mode, ForgeMode>>>> = {
  "forge-selftest": { vulnerable: SELFTEST, naive: SELFTEST, fixed: SELFTEST },
  "poisoned-pipeline": POISONED_PIPELINE,
  "release-tag-bypass": RELEASE_TAG_BYPASS,
  "stale-contractor-token": STALE_CONTRACTOR_TOKEN,
  "history-rewrite-unlogged": HISTORY_REWRITE_UNLOGGED,
};

/** The mode's policy, or undefined for a lesson or mode the forge doesn't have. */
export function policyOf(lesson: string, mode: string): ForgeMode | undefined {
  if (!Object.hasOwn(FORGE_VARIANTS, lesson) || !isMode(mode)) return undefined;
  return FORGE_VARIANTS[lesson]![mode];
}
