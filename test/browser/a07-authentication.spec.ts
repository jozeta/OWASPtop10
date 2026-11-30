import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { ORIGINS, clearIntranetTmp, demoFences, inAttacker, portalSql, postForm, resetA07Portal } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Shows, Step, TerminalCase } from "./victim-cases.ts";

// brute-force-hydra: hydra (or ffuf) first, then Linnea's sign-in in the Victim pane with the lesson's two fences
// (Fixed repeats them after ffuf, and lands on the locked page).
const HYDRA = await demoFences("A07/brute-force/hydra.md");
const [HYDRA_STAFF, HYDRA_SECRET] = await demoFences("A07/brute-force/hydra.md", "victim");
const linneaSignsIn = (shows: Shows): Step[] => [{ fill: { staff: HYDRA_STAFF!, secret: HYDRA_SECRET! }, submit: "button[type=submit]", shows }];
const SIGNED_IN = { selector: ".who", text: /linnea\.forsberg/ };
const LOCKED = { selector: "p.alert", text: /locked for 15 minutes/ };
/** A wrong guess first, so the page with its message is checked to fit too. */
const WRONG: Step = { fill: { staff: HYDRA_STAFF!, secret: "not-her-password" }, submit: "button[type=submit]", shows: { selector: "p.alert", text: /Wrong staff ID or password/ } };

// credential-stuffing: the leaked list replayed from the attacker box, then Sofia's sign-in in the Victim pane. In
// Fixed nobody gets in; the lesson ends in Sofia's Fjordpost mailbox (its victim-mail fence) on the breach notice.
const STUFFING = await demoFences("A07/credential-stuffing/leaked-list.md");
const [STUFFING_USER, STUFFING_SECRET, SOFIA_MAIL_SECRET] = await demoFences("A07/credential-stuffing/leaked-list.md", "victim");
const MAIL_SIGN_IN = { selector: "h1", text: /Sign in to your mailbox/ };
const BREACH_NOTICE = { selector: "body", text: /Your Nordvik password was found in a data breach/ };
const sofiaSignsIn = (shows: Shows): Step[] => [{ fill: { customer: STUFFING_USER!, secret: STUFFING_SECRET! }, submit: "button[type=submit]", shows }];
const SOFIA_IN = { selector: "h1", text: /Welcome back, sofia\.nyman/ };
/** Fixed answers a breached password exactly like a wrong one. */
const SOFIA_BREACHED = { selector: "p.alert", text: /Invalid username or password/ };

// password-spraying: the spray from the attacker box, then Mattias's sign-in in the Victim pane. In
// Fixed the attacker box is cut off (its own fence shows the refusal), but Mattias, from another
// source, still signs in.
const SPRAY = await demoFences("A07/password-spraying/one-password.md");
const [SPRAY_STAFF, SPRAY_SECRET] = await demoFences("A07/password-spraying/one-password.md", "victim");
const mattiasSignsIn = (shows: Shows): Step[] => [{ fill: { staff: SPRAY_STAFF!, secret: SPRAY_SECRET! }, submit: "button[type=submit]", shows }];
const MATTIAS_IN = { selector: ".who", text: /mattias\.holmgren/ };

// user-enum-messages: ffuf from the attacker box, then the lesson's names and addresses in the Victim
// pane: the sign-in's two messages (Vulnerable), the reset's "No customer uses" (Naive), and the
// neutral answer for a stranger and a customer alike (Fixed).
const ENUM = await demoFences("A07/user-enumeration/error-messages.md");
const [ENUM_STRANGER, ENUM_SECRET, ENUM_CUSTOMER, , ENUM_STRANGER_ADDRESS, ENUM_CUSTOMER_ADDRESS] = await demoFences("A07/user-enumeration/error-messages.md", "victim");
const enumSignIn = (customer: string, shows: Shows): Step => ({ fill: { customer, secret: ENUM_SECRET! }, submit: "button[type=submit]", shows });
const enumAskCode = (address: string, shows: Shows): Step[] => [
  { goto: "reset", shows: { selector: "h1", text: /Reset your password/ } },
  { fill: { address }, submit: "button[type=submit]", shows },
];
const NO_SUCH_CUSTOMER = { selector: "p.alert", text: /No customer with that username\./ };
const WRONG_FOR_CUSTOMER = { selector: "p.alert", text: /Wrong password for that customer\./ };
const ONE_MESSAGE = { selector: "p.alert", text: /Invalid username or password\./ };
const NO_CUSTOMER_USES = { selector: "p.notice", text: /No customer uses nils\.ek@nordvik\.example\./ };
const neutral = (address: string) => ({ selector: "p.notice", text: new RegExp(`If ${address.replace(/\./g, "\\.")} is registered, we have sent a 6-digit code to it\\.`) });

// user-enum-timing: no timing in the browser; the sign-in refusal for a stranger and a customer is the
// same message in every mode, and the page fits.
const [TIMING_STRANGER, TIMING_SECRET, TIMING_CUSTOMER] = await demoFences("A07/user-enumeration/response-timing.md", "victim");
const timingSignIn = (customer: string): Step => ({ fill: { customer, secret: TIMING_SECRET! }, submit: "button[type=submit]", shows: ONE_MESSAGE });
const timingCase = (mode: "vulnerable" | "naive" | "fixed"): TerminalCase => ({ variant: "user-enum-timing", target: "portal", mode, steps: [timingSignIn(TIMING_STRANGER!), timingSignIn(TIMING_CUSTOMER!)], landing: ONE_MESSAGE });

// session-fixation: the Victim pane is the attacker's browser. The attacker's link (an attacker-web fence) tosses
// the chosen id into it and lands on the intranet's sign-in; the victim bot (Henrik) follows the same link and signs
// in; the directory (a victim-link) then opens as Henrik (Vulnerable) or on the sign-in page (Naive, strict mode).
// The issued-id link is the bot's alone, and its replay runs from the attacker box (grep exits 1 where refused).
const FIXATION = await demoFences("A07/session-management/fixation.md");
const HENRIK_IN = { selector: ".who", text: /henrik\.dahl/ };
const INTRANET_SIGN_IN = { selector: "h1", text: /Nordvik sign-in/ };
const REPLAYED = /^Signed in as henrik\.dahl$/m;
const fixationChosen = (mode: "vulnerable" | "naive", n: 0 | 1): TerminalCase => {
  const signIn = `${ORIGINS.intranet}/v/session-fixation/${mode}/sso/login`;
  const lands = mode === "vulnerable" ? HENRIK_IN : INTRANET_SIGN_IN;
  return {
    variant: "session-fixation",
    target: "intranet",
    mode,
    name: "chosen id",
    steps: [
      { openAttacker: n, address: signIn, shows: INTRANET_SIGN_IN },
      { runVictim: n },
      { openLink: n, shows: lands, ...(mode === "naive" ? { address: signIn } : {}) },
    ],
    landing: lands,
  };
};
const fixationIssued = (mode: "naive" | "fixed", bot: number, replay: number, works: boolean): TerminalCase => ({
  variant: "session-fixation",
  target: "intranet",
  mode,
  name: "issued id",
  steps: [{ runVictim: bot }],
  landing: INTRANET_SIGN_IN,
  afterwards: works ? { run: [FIXATION[replay]!], prints: REPLAYED } : { run: [FIXATION[replay]!], prints: /^$/ },
});

// session-logout: the attacker box signs in as Anna with "Keep me signed in" (the jar is the thief's copy) and she
// signs out (the lesson's fences for the mode); what the thief hands to the attacker's page then opens in the Victim
// pane: Vulnerable the invoices, Naive the sign-in for the session alone and the invoices for the whole jar (the
// remember-me cookie), Fixed the sign-in both times.
const LOGOUT = await demoFences("A07/session-management/logout.md");
const ANNA_IN = { selector: "h1", text: /Welcome back, anna\.berg/ };
const SIGN_IN_PAGE = { selector: "h1", text: /Sign in to the customer portal/ };
const LOGOUT_STASHED = /^Stashed nordvik_portal_(session|remember) for session-logout\/[a-z]+ /m;
const logoutCase = (mode: "vulnerable" | "naive" | "fixed", name: string, run: string[], web: number, lands: "invoices" | "login", shows: Shows): TerminalCase => ({
  variant: "session-logout",
  target: "portal",
  mode,
  name,
  attacker: { run, prints: LOGOUT_STASHED },
  steps: [{ openAttacker: web, address: `${ORIGINS.portal}/v/session-logout/${mode}/${lands}`, shows }],
  landing: shows,
});

// session-id-in-url: the Victim pane is the attacker's browser. The attacker's link (an attacker-web fence) lands on
// the portal's sign-in with her chosen sid in the address; the victim bot (Erik) follows the same link and signs in;
// the chosen sid's address (a victim-link) then opens his invoices (Vulnerable) or the sign-in (Naive, Fixed). The
// issued sid is the bot's alone, and its replay runs from the attacker box.
const SID_URL = await demoFences("A07/session-management/id-in-url.md");
const CHOSEN_SID = "a7".repeat(32);
const SID_LESSON = `${ORIGINS.portal}/v/session-id-in-url`;
const ERIK_IN = { selector: "h1", text: /Welcome back, erik\.lund/ };
const PORTAL_SIGN_IN = { selector: "h1", text: /Sign in to the customer portal/ };
const ERIK_REPLAYED = /^Welcome back, erik\.lund$/m;
/** `<mode base><page>?sid=<a sid the portal issued>`: 64 hex characters, never the attacker's chosen sid. */
const issuedAt = (mode: string, page: string) => new RegExp(`^${`${SID_LESSON}/${mode}/${page}`.replace(/[.?]/g, "\\$&")}\\?sid=(?!${CHOSEN_SID})[0-9a-f]{64}$`);
const sidCase = (mode: "vulnerable" | "naive" | "fixed", name: string, steps: Step[], landing: Shows, afterwards?: TerminalCase["afterwards"]): TerminalCase => ({
  variant: "session-id-in-url",
  target: "portal",
  mode,
  name,
  // Vulnerable and Naive hand out a sid on the sign-in page; Fixed shows the page as it is.
  ...(mode === "fixed" ? {} : { entryAddress: issuedAt(mode, "login") }),
  steps,
  landing,
  ...(afterwards ? { afterwards } : {}),
});

// predictable-reset-token: Anna asks for a reset link in the Victim pane (the neutral answer). Then a
// live link (Vulnerable and Naive store the token itself, read from Postgres; Fixed stores only the
// hash, so the test plants a row for a token it made) opens "Choose a new password", the change goes
// through, and the same link is dead afterwards.
const RESET_USER = "anna.berg";
const [ANNA_MAIL_SECRET, RESET_ERIK, RESET_TAKEN] = await demoFences("A07/password-reset/predictable-token.md", "victim");
const RESET_TOOLS = await demoFences("A07/password-reset/predictable-token.md");
// The lesson's Vulnerable story in the Victim pane: after reset-recipe.py asked for Anna's own reset, her mailbox with
// the link (the recipe in plain sight); then, after reset-guess.py chose Erik's password, his sign-in with it.
const ANNA_RESET_MAIL = { selector: "body", text: /Reset your Nordvik password[\s\S]*\/v\/predictable-reset-token\/vulnerable\/reset\/choose\?token=[0-9a-f]{32}/ };
const resetMailCase: TerminalCase = {
  variant: "predictable-reset-token",
  target: "portal",
  mode: "vulnerable",
  name: "Anna's reset mail",
  attacker: { run: [RESET_TOOLS[1]!], prints: /^token = md5\("anna\.berg:\d+"\) {2}✓$/m },
  steps: [
    { openLink: 0, shows: { selector: "h1", text: /Sign in to your mailbox/ } },
    { fill: { secret: ANNA_MAIL_SECRET! }, submit: "button[type=submit]", shows: ANNA_RESET_MAIL },
  ],
  landing: ANNA_RESET_MAIL,
};
const resetTakeOverCase: TerminalCase = {
  variant: "predictable-reset-token",
  target: "portal",
  mode: "vulnerable",
  name: "Erik's account",
  attacker: { run: [RESET_TOOLS[2]!], prints: /^new password taken-over-7: Your password has been changed\.$/m },
  steps: [
    { openLink: 1, shows: { selector: "h1", text: /Sign in to the customer portal/ } },
    { fill: { customer: RESET_ERIK!, secret: RESET_TAKEN! }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, erik\.lund/ } },
  ],
  landing: { selector: "h1", text: /Welcome back, erik\.lund/ },
};
const LINK_SENT = { selector: "p.notice", text: /If that customer exists, we have emailed a link\./ };
const CHOOSE_PAGE = { selector: "h1", text: /Choose a new password/ };
const PASSWORD_CHANGED = { selector: "p.notice", text: /Your password has been changed\./ };
const LINK_DEAD = { selector: "p.alert", text: /This link is not valid or has expired\./ };
const resetAsk = (mode: "vulnerable" | "naive" | "fixed"): TerminalCase => ({
  variant: "predictable-reset-token",
  target: "portal",
  mode,
  steps: [{ fill: { customer: RESET_USER }, submit: "button[type=submit]", shows: LINK_SENT }],
  landing: LINK_SENT,
  absent: ["input[name=token]"],
});
const resetChoose = (mode: "vulnerable" | "naive" | "fixed", token: string): TerminalCase => ({
  variant: "predictable-reset-token",
  target: "portal",
  mode,
  steps: [
    { goto: `reset/choose?token=${token}`, shows: CHOOSE_PAGE },
    { fill: { secret: "anna-new-pass-1" }, submit: "button[type=submit]", shows: PASSWORD_CHANGED },
    { goto: `reset/choose?token=${token}`, shows: LINK_DEAD },
  ],
  landing: LINK_DEAD,
  absent: ["form"],
});
/** A live link's token for Anna in `mode`: the stored token itself, or (Fixed, which keeps a hash) one planted for the test. */
async function liveToken(mode: "vulnerable" | "naive" | "fixed"): Promise<string> {
  const scope = `'predictable-reset-token/${mode}'`;
  const anna = `(SELECT id FROM customers WHERE username = '${RESET_USER}')`;
  if (mode !== "fixed") return (await portalSql(`SELECT token FROM reset_tokens WHERE scope = ${scope} AND customer_id = ${anna} ORDER BY id DESC LIMIT 1`)).trim();
  const token = randomBytes(32).toString("hex");
  await portalSql(`INSERT INTO reset_tokens (scope, customer_id, token) VALUES (${scope}, ${anna}, '${createHash("sha256").update(token).digest("hex")}')`);
  return token;
}

// mfa-code-brute-force: Erik's password in the Victim pane gets the code page (3 digits, Fixed 6), a
// wrong code "That code is wrong." with the form back, and Naive's fifth wrong code ends the sign-in
// with no form. "99" is never a code (they have 3 or 6 digits), so it is always wrong.
const [MFA_USER, MFA_SECRET] = await demoFences("A07/mfa/code-brute-force.md", "victim");
const CODE_PAGE = (digits: number) => ({ selector: "p.muted", text: new RegExp(`Enter the ${digits}-digit code we emailed to e•••@nordvik\\.example\\.`) });
const CODE_WRONG = { selector: "p.alert", text: /That code is wrong\./ };
const CODE_ENDED = { selector: "p.alert", text: /Too many wrong codes\. Sign in again\./ };
const wrongCode = (shows: Shows): Step => ({ fill: { code: "99" }, submit: "button[type=submit]", shows });
/**
 * Back to the code page by way of the sign-in page (the pending session stays), so the next wrong
 * code is typed into a fresh page: two wrong-code pages in a row look alike, and the next fill could
 * reach the old one.
 */
const backToCode = (digits: number): Step[] => [
  { goto: "login", shows: { selector: "h1", text: /Sign in to the customer portal/ } },
  { goto: "login/code", shows: CODE_PAGE(digits) },
];
const mfaCase = (mode: "vulnerable" | "naive" | "fixed"): TerminalCase => ({
  variant: "mfa-code-brute-force",
  target: "portal",
  mode,
  steps: [
    { fill: { customer: MFA_USER!, secret: MFA_SECRET! }, submit: "button[type=submit]", address: `${ORIGINS.portal}/v/mfa-code-brute-force/${mode}/login/code`, shows: CODE_PAGE(mode === "fixed" ? 6 : 3) },
    ...(mode === "naive" ? [1, 2, 3, 4].flatMap(() => [wrongCode(CODE_WRONG), ...backToCode(3)]).concat(wrongCode(CODE_ENDED)) : [wrongCode(CODE_WRONG)]),
  ],
  landing: mode === "naive" ? CODE_ENDED : CODE_WRONG,
  ...(mode === "naive" ? { absent: ["form"] } : {}),
});

// mfa-code-brute-force, the other half: ffuf finds the code from the attacker box (the lesson's fences), the jar's
// session goes to the attacker's page, and the Victim pane opens Erik's invoices without his code.
const MFA = await demoFences("A07/mfa/code-brute-force.md");
// Fixed ends on Erik's own sign-in after the attacker's runs: three sign-ins (the lesson's sign-in fence, three times,
// stands in for the loop's first three; the loop itself is a stack test) use up his codes, and the page says so.
const MFA_CAPPED = { selector: "p.alert", text: /Too many sign-in attempts\. Try again in 15 minutes\./ };
const mfaCappedCase: TerminalCase = {
  variant: "mfa-code-brute-force",
  target: "portal",
  mode: "fixed",
  name: "Erik's sign-in after the attack",
  attacker: { run: [MFA[7]!, MFA[7]!, MFA[7]!], prints: /^erik\.lund: 303 -> \/v\/mfa-code-brute-force\/fixed\/login\/code /m },
  steps: [{ fill: { customer: MFA_USER!, secret: MFA_SECRET! }, submit: "button[type=submit]", shows: MFA_CAPPED }],
  landing: MFA_CAPPED,
};
const mfaLandCase = (mode: "vulnerable"): TerminalCase => ({
  variant: "mfa-code-brute-force",
  target: "portal",
  mode,
  name: "ffuf, then the session in the Victim pane",
  attacker: { run: MFA.slice(0, 3), prints: /^Stashed nordvik_portal_session for mfa-code-brute-force\/vulnerable /m },
  steps: [{ openAttacker: 0, address: `${ORIGINS.portal}/v/mfa-code-brute-force/${mode}/invoices`, shows: ERIK_IN }],
  landing: ERIK_IN,
});

// mfa-step-skipped: Erik's password in the Victim pane gets the code page; then the attacker's move,
// straight to a signed-in page. Vulnerable opens My invoices, Naive sends it back to the code but opens
// Account, and Fixed (no session before the code) sends it to sign in.
const [SKIP_USER, SKIP_SECRET, , , , , SKIP_MAIL_SECRET] = await demoFences("A07/mfa/step-skipped.md", "victim");
/** The lesson's victim-links in page order (0 Vulnerable's invoices, 1-2 Naive's, 3-4 Fixed's), then its victim-mail (5). */
const SKIP_LINK = { vulnerable: { invoices: 0 }, naive: { invoices: 1, account: 2 }, fixed: { invoices: 3, account: 4 } } as const;
const ERIK_CODE_MAIL = { selector: "body", text: /Your Nordvik sign-in code[\s\S]*Your sign-in code is \d{6}\./ };
const SKIP_REFUNDS = { selector: "section[aria-label=Refunds]", text: /SE00 1111 2222 3333 4444 5555/ };
/** `lands`: where the page redirects the frame, when it does (Naive to the code, Fixed to the sign-in). */
const skipCase = (mode: "vulnerable" | "naive" | "fixed", page: "invoices" | "account", shows: Shows, lands?: string): TerminalCase => ({
  variant: "mfa-step-skipped",
  target: "portal",
  mode,
  name: page,
  steps: [
    { fill: { customer: SKIP_USER!, secret: SKIP_SECRET! }, submit: "button[type=submit]", address: `${ORIGINS.portal}/v/mfa-step-skipped/${mode}/login/code`, shows: CODE_PAGE(6) },
    { openLink: (SKIP_LINK[mode] as Record<string, number>)[page]!, shows, ...(lands ? { address: `${ORIGINS.portal}/v/mfa-step-skipped/${mode}/${lands}` } : {}) },
  ],
  landing: shows,
});

/**
 * The A07 lessons, one row per case: the attacker box's commands (`attacker`), the steps in the
 * Victim frame, then the lesson's follow-up fences (`afterwards`). Each lesson adds its rows.
 */
const CASES: TerminalCase[] = [
  { variant: "brute-force-hydra", target: "intranet", mode: "vulnerable", attacker: { run: [HYDRA[0]!], prints: /password: Kanelbulle1/ }, steps: [WRONG, ...linneaSignsIn(SIGNED_IN)], landing: SIGNED_IN },
  { variant: "brute-force-hydra", target: "intranet", mode: "naive", attacker: { run: [HYDRA[3]!], prints: /Kanelbulle1/ }, steps: linneaSignsIn(SIGNED_IN), landing: SIGNED_IN },
  // Fixed: ffuf alone (it prints nothing), then Linnea's own sign-in with the lesson's Fixed fences: the locked page.
  { variant: "brute-force-hydra", target: "intranet", mode: "fixed", attacker: { run: [HYDRA[4]!], prints: /^\s*$/ }, steps: linneaSignsIn(LOCKED), landing: LOCKED, absent: ["form.signin-form"] },
  { variant: "password-spraying", target: "intranet", mode: "vulnerable", attacker: { run: [SPRAY[1]!], prints: /login: mattias\.holmgren\s+password: Vinter2021!/ }, steps: mattiasSignsIn(MATTIAS_IN), landing: MATTIAS_IN },
  { variant: "password-spraying", target: "intranet", mode: "naive", attacker: { run: [SPRAY[2]!], prints: /login: mattias\.holmgren/ }, steps: mattiasSignsIn(MATTIAS_IN), landing: MATTIAS_IN },
  { variant: "password-spraying", target: "intranet", mode: "fixed", attacker: { run: [SPRAY[3]!, SPRAY[4]!], prints: /0 valid password[\s\S]*Too many failed sign-ins from your address/ }, steps: mattiasSignsIn(MATTIAS_IN), landing: MATTIAS_IN },
  { variant: "credential-stuffing", target: "portal", mode: "vulnerable", attacker: { run: [STUFFING[1]!], prints: /login: sofia\.nyman\s+password: cloudberry-jam-3/ }, steps: sofiaSignsIn(SOFIA_IN), landing: SOFIA_IN },
  { variant: "credential-stuffing", target: "portal", mode: "naive", attacker: { run: [STUFFING[4]!], prints: /^sofia\.nyman: 303 -> invoices$/m }, steps: sofiaSignsIn(SOFIA_IN), landing: SOFIA_IN },
  { variant: "credential-stuffing", target: "portal", mode: "fixed", name: "breached sign-in", attacker: { run: [STUFFING[5]!], prints: /^no match$/m }, steps: sofiaSignsIn(SOFIA_BREACHED), landing: SOFIA_BREACHED },
  {
    variant: "credential-stuffing",
    target: "portal",
    mode: "fixed",
    name: "the breach notice",
    attacker: { run: [STUFFING[5]!], prints: /^no match$/m },
    steps: [{ openLink: 0, shows: MAIL_SIGN_IN }, { fill: { secret: SOFIA_MAIL_SECRET! }, submit: "button[type=submit]", shows: BREACH_NOTICE }],
    landing: BREACH_NOTICE,
  },
  { variant: "user-enum-messages", target: "portal", mode: "vulnerable", attacker: { run: [ENUM[0]!], prints: /^sofia\.nyman$/m }, steps: [enumSignIn(ENUM_STRANGER!, NO_SUCH_CUSTOMER), enumSignIn(ENUM_CUSTOMER!, WRONG_FOR_CUSTOMER)], landing: WRONG_FOR_CUSTOMER },
  { variant: "user-enum-messages", target: "portal", mode: "naive", attacker: { run: [ENUM[2]!], prints: /^erik\.lund@nordvik\.example$/m }, steps: [enumSignIn(ENUM_STRANGER!, ONE_MESSAGE), ...enumAskCode(ENUM_STRANGER_ADDRESS!, NO_CUSTOMER_USES)], landing: NO_CUSTOMER_USES },
  {
    variant: "user-enum-messages",
    target: "portal",
    mode: "fixed",
    steps: [enumSignIn(ENUM_STRANGER!, ONE_MESSAGE), ...enumAskCode(ENUM_STRANGER_ADDRESS!, neutral(ENUM_STRANGER_ADDRESS!)), ...enumAskCode(ENUM_CUSTOMER_ADDRESS!, neutral(ENUM_CUSTOMER_ADDRESS!))],
    landing: neutral(ENUM_CUSTOMER_ADDRESS!),
  },
  timingCase("vulnerable"),
  timingCase("naive"),
  timingCase("fixed"),
  fixationChosen("vulnerable", 0),
  fixationChosen("naive", 1),
  fixationIssued("naive", 2, 0, true),
  fixationIssued("fixed", 3, 1, false),
  logoutCase("vulnerable", "stolen session", LOGOUT.slice(0, 3), 0, "invoices", ANNA_IN),
  logoutCase("naive", "session only", LOGOUT.slice(3, 6), 1, "login", SIGN_IN_PAGE),
  logoutCase("naive", "whole jar", LOGOUT.slice(3, 7), 2, "invoices", ANNA_IN),
  logoutCase("fixed", "whole jar", LOGOUT.slice(7, 11), 4, "login", SIGN_IN_PAGE),
  sidCase("vulnerable", "chosen sid", [
    { openAttacker: 0, address: `${SID_LESSON}/vulnerable/login?sid=${CHOSEN_SID}`, shows: PORTAL_SIGN_IN },
    { runVictim: 0 },
    { openLink: 0, shows: ERIK_IN },
  ], ERIK_IN),
  sidCase("naive", "chosen sid", [{ runVictim: 1 }, { openLink: 1, address: issuedAt("naive", "login"), shows: PORTAL_SIGN_IN }], PORTAL_SIGN_IN),
  sidCase("naive", "issued sid", [{ runVictim: 2 }], PORTAL_SIGN_IN, { run: [SID_URL[0]!], prints: ERIK_REPLAYED }),
  // Fixed ignores the sid: the chosen sid's address is the sign-in page, with no sid in it.
  sidCase("fixed", "chosen sid", [{ runVictim: 3 }, { openLink: 2, address: `${SID_LESSON}/fixed/login`, shows: PORTAL_SIGN_IN }], PORTAL_SIGN_IN),
  mfaCase("vulnerable"),
  mfaCase("naive"),
  mfaCase("fixed"),
  mfaLandCase("vulnerable"),
  mfaCappedCase,
  skipCase("vulnerable", "invoices", ERIK_IN),
  skipCase("naive", "invoices", CODE_PAGE(6), "login/code"),
  skipCase("naive", "account", SKIP_REFUNDS),
  skipCase("fixed", "invoices", PORTAL_SIGN_IN, "login"),
  skipCase("fixed", "account", PORTAL_SIGN_IN, "login"),
  {
    variant: "mfa-step-skipped",
    target: "portal",
    mode: "fixed",
    name: "Erik's code in his mailbox",
    steps: [
      { fill: { customer: SKIP_USER!, secret: SKIP_SECRET! }, submit: "button[type=submit]", address: `${ORIGINS.portal}/v/mfa-step-skipped/fixed/login/code`, shows: CODE_PAGE(6) },
      { openLink: 5, shows: { selector: "h1", text: /Sign in to your mailbox/ } },
      { fill: { secret: SKIP_MAIL_SECRET! }, submit: "button[type=submit]", shows: ERIK_CODE_MAIL },
    ],
    landing: ERIK_CODE_MAIL,
  },
  resetMailCase,
  resetTakeOverCase,
];

// The lessons change portal rows, add codes and tokens, and fill the intranet's failure counters:
// never rely on test order.
test.beforeEach(async () => {
  await resetA07Portal();
  await clearIntranetTmp();
  // Portal sessions live in memory: sign out the attacker's chosen sid, which an earlier case made Erik's.
  await postForm(`${SID_LESSON}/vulnerable/logout?sid=${CHOSEN_SID}`, {});
});
// Leave the A07 tables empty (remember-me rows), as portal-app.test.ts expects them.
test.afterAll(resetA07Portal);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      if (c.attacker) {
        const r = await inAttacker(c.attacker.run);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.attacker.prints);
      }
      await play(page, c);
      if (c.afterwards) {
        const r = await inAttacker(c.afterwards.run);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.afterwards.prints);
      }
    });
  }
}

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    test(`predictable-reset-token (${mode}): the reset form, a live link and a dead one land where the lesson says and fit the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, resetAsk(mode));
      const token = await liveToken(mode);
      expect(token).toMatch(/^[0-9a-f]{32,64}$/);
      await play(page, resetChoose(mode, token));
    });
  }
}

test("the A07 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
