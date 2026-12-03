// The A06 lessons' payloads and what each mode does with them (F13): each lesson's stack test plays its own rows,
// and the Fixed matrix (a06-fixed-matrix.test.ts) imports the table instead of repeating it.
import type { Mode } from "../../packages/trace/src/types.ts";

/** lodash-pollution: the settings imports the lesson types into Account → Import settings. */
export const LODASH_PAYLOADS = {
  /** CVE-2018-3721: a `__proto__` key that `merge` follows onto Object.prototype (fixed in 4.17.5). */
  proto: '{"__proto__":{"isAdmin":true}}',
  /** CVE-2018-16487: `constructor.prototype`, which 4.17.5 to 4.17.10 still follow (fixed in 4.17.11). */
  constructor: '{"constructor":{"prototype":{"isAdmin":true}}}',
  /** The feature itself: a plain import every mode takes. */
  legit: '{"newsletter":false}',
} as const;

/** Whether an import of each payload opens the back office for a customer, by mode (the lodash each mode pins). */
export const LODASH_OPENS: Readonly<Record<Mode, { proto: boolean; constructor: boolean }>> = {
  vulnerable: { proto: true, constructor: true },
  naive: { proto: false, constructor: true },
  fixed: { proto: false, constructor: false },
};

/** The lodash each mode installs, as `third-party-notices.txt` names it and vulncheck reads it. */
export const LODASH_VERSIONS: Readonly<Record<Mode, string>> = { vulnerable: "4.17.4", naive: "4.17.10", fixed: "4.17.21" };

/** The back office's heading when it opens, and its refusal (no apostrophes, so a match never trips on one). */
export const LODASH_OFFICE = "Back office · Customers";
export const LODASH_REFUSED = "You do not have access to the back office.";
