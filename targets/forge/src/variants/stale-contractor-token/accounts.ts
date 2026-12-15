// CICD-SEC-2 stale-contractor-token's accounts, the same in every mode (outside the Fix diff). Jonas Berg (ext.jonas)
// was a contractor on the status site until October, when offboarding disabled his account in Nordvik's directory.
// He signed in to Nordvik Git with a password (git saved it on his laptop) or with a personal access token he made in
// June. The laptop was sold with both on it (the attacker image's /opt/leaks/jonas-laptop/<mode>/). Each mode has its
// own values, so one mode's leak never signs in to another. Whether a disabled account's password or token still signs
// in is the mode's.
import type { ForgeMode, Mode } from "../mode.ts";
import { sameSecret } from "../mode.ts";

export const CONTRACTOR = "ext.jonas";
export const MAIN = "refs/heads/main";

/** An account in Nordvik's directory: offboarding sets the day it was disabled. */
export interface Account {
  name: string;
  disabledOn: string | null;
}
/** A personal access token: whose it is and the day it was made. */
export interface PersonalToken {
  owner: Account;
  createdOn: string;
}

export const JONAS: Account = { name: CONTRACTOR, disabledOn: "2026-10-30" };
export const TOKEN_CREATED = "2026-06-02";

/** The sold laptop's saved password and personal access token, per mode (fake values, in no wordlist). */
export const LAPTOP: Readonly<Record<Mode, { password: string; token: string }>> = {
  vulnerable: { password: "blabarsris-Molo-34", token: "DEMO-PAT-JONAS-4C1E8A93D27B605F-NOT-REAL" }, // secret-scan:allow
  naive: { password: "sjobod-Tang-61", token: "DEMO-PAT-JONAS-9B72F0C4E1D8A356-NOT-REAL" }, // secret-scan:allow
  fixed: { password: "granskog-Lav-09", token: "DEMO-PAT-JONAS-E5A13D96B0C247F8-NOT-REAL" }, // secret-scan:allow
};

/** Which of the mode's credentials a sign-in gave: ext.jonas's password, his token, or neither (null). */
export type Credential = { account: Account; via: "password" } | { account: Account; via: "token"; token: PersonalToken };

export function credentialOf(user: string, secret: string, mode: Mode): Credential | null {
  if (user !== CONTRACTOR) return null;
  if (sameSecret(secret, LAPTOP[mode].password)) return { account: JONAS, via: "password" };
  if (sameSecret(secret, LAPTOP[mode].token)) return { account: JONAS, via: "token", token: { owner: JONAS, createdOn: TOKEN_CREATED } };
  return null;
}

/** The status site's repository rules: any signed-in account may push (Jonas had push rights), and main deploys. */
export const SITE_RULES: Pick<ForgeMode, "deploysOn"> = {
  deploysOn: (event) => event.ref === MAIN,
};
