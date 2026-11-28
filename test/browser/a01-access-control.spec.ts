import { expect, test } from "@playwright/test";
import { ORIGINS, demoFences, inAttacker, portalSql, resetA01Portal } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { Case, Step } from "./victim-cases.ts";

/**
 * A case, and the lesson's attacker-terminal fences to run (in one shell) before its steps, with a
 * line their output must have (`prints`). `name` tells apart two cases of one variant and mode.
 */
type A01Case = Case & { name?: string; attacker?: { run: string[]; prints: RegExp }; afterwards?: { run: string[]; prints: RegExp } };

/** Signs in on the portal's login page as Anna, the attacker of the A01 lessons; she lands on My invoices. */
const ANNA: Step = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, anna\.berg/ } };

/** In idor-uuid-leak a sign-in lands on the Overview, whose widget lists Anna's one open invoice. */
const ANNA_OVERVIEW: Step = { ...ANNA, shows: { selector: "ul.open-invoices", text: /NV-2021-0192/ } };
/**
 * In a case's steps and landing, replaced with Erik's open invoice's UUID. The seed generates it, so
 * each test reads it from the database itself, after the reset beforeEach does, not at module load.
 */
const ERIKS_UUID = "ERIKS-UUID";
const eriksUuid = async () => (await portalSql("SELECT public_id FROM invoices WHERE number = 'NV-2021-0187'")).trim();
/** The case with ERIKS_UUID replaced in its steps' paths and texts and in its landing. */
function withUuid(c: A01Case, uuid: string): A01Case {
  const re = (r: RegExp) => new RegExp(r.source.replaceAll(ERIKS_UUID, uuid), r.flags);
  const steps = c.steps.map((s) => ({ ...s, ...(s.goto ? { goto: s.goto.replaceAll(ERIKS_UUID, uuid) } : {}), ...(s.shows ? { shows: { ...s.shows, text: re(s.shows.text) } } : {}) }) as Step);
  return { ...c, steps, landing: { ...c.landing, text: re(c.landing.text) } };
}

/**
 * horizontal-password's fences: [0] Anna's jar sign-in, [2] the change through the hidden field,
 * [5] the naive sign-in, [6] the change without the current password (refused), [7] the change with
 * Anna's current password (to taken-over-2).
 */
const HORIZONTAL = await demoFences("A01/privilege-escalation/horizontal.md");
const PASSWORD_PAGE: Step = { goto: "account/password", shows: { selector: "h1", text: /Change password/ } };
/** Erik signs in in the frame with the password Anna set (a new sign-in replaces her session cookie). */
const ERIK_WITH = (secret: string, shows: Step["shows"] & object): Step[] => [
  { goto: "login", shows: { selector: "h1", text: /Sign in/ } },
  { fill: { customer: "erik.lund", secret }, submit: "button[type=submit]", shows },
];
const ERIK_IN: Step["shows"] & object = { selector: "h1", text: /Welcome back, erik\.lund/ };
const REFUSED: Step["shows"] & object = { selector: "p.alert", text: /Invalid username or password/ };
const PASSWORD_CHANGED = /^Your password has been changed\.$/m;

/**
 * vertical-admin-api's fences: [0] Anna's jar sign-in, [2] the admin API on Vulnerable, [4] the naive
 * sign-in, [6] the `api/Admin/` bypass, [7] the fixed sign-in, [8] and [9] the two requests on Fixed.
 */
const VERTICAL = await demoFences("A01/privilege-escalation/vertical.md");
/** Anna's invoice row's status badge on My invoices. */
const ANNAS_BADGE = (text: RegExp): Step["shows"] & object => ({ selector: 'tr:has-text("NV-2021-0192") .badge', text });
/** In a case's attacker lines and trace lines, replaced with a value unique to each test (the trace history is never cleared). */
const RUN = "RUN-MARKER";
const MARKED_PAID =/^\{"number":"NV-2021-0192","status":"paid"\}$/m;

/** missing-function-check: the export's five rows (its last is Lars), and the refusal page. */
const EXPORT_TABLE: Step["shows"] & object = { selector: "table.export tbody", text: /lars\.holm@nordvik\.example/ };
const NO_ACCESS: Step["shows"] & object = { selector: "p.alert", text: /don't have access/ };
const EXPORT_KEY = "nv-export-2021"; // secret-scan:allow

/** forced-browsing: November's report (plain text), and the portal's 404 page. */
const REPORT = "reports/2021-11-customers.txt";
const ERIK_IN_REPORT: Step["shows"] & object = { selector: "body", text: /erik\.lund@nordvik\.example/ };
const NOT_FOUND: Step["shows"] & object = { selector: "h1", text: /Page not found/ };

/**
 * mass-assignment's fences: [0] Anna's jar sign-in, [1] the update with `role`, [5] the naive sign-in,
 * [7] the update with `ROLE`, [10] the fixed sign-in, [11] and [12] both updates on Fixed. The session
 * keeps its role, so the frame signs Anna in after the attacker's update and that sign-in reads it.
 */
const MASS = await demoFences("A01/mass-assignment/role-in-profile.md");
const SAVED = /^\{"ok":true\}$/m;
const ANNA_IN_OFFICE: Step = { ...ANNA, shows: { selector: ".greeting", text: /Welcome back, anna\.berg/ } };
/** Anna's row in the back office's customer list, with the admin badge. */
const ANNA_ADMIN: Step["shows"] & object = { selector: 'ul.people li:has-text("anna.berg") .role', text: /admin/ };

/**
 * path-traversal: the Demo step's victim links, in page order: [0] the travel policy, [1] /etc/passwd,
 * [2] the salaries (Naive), [3] and [4] the same two under Fixed.
 */
const TRAVEL: Step["shows"] & object = { selector: "pre.document", text: /Travel policy/ };
const PASSWD: Step["shows"] & object = { selector: "pre.document", text: /^root:x:0:0:root:\/root:\/bin\/bash$/m };
const SALARIES: Step["shows"] & object = { selector: "pre.document", text: /Viktor Strand\s+People and culture partner/ };
const NO_DOCUMENT: Step["shows"] & object = { selector: "p.alert", text: /We couldn't find that document\./ };

/**
 * path-traversal-filter: the Demo step's victim links, in page order: [0] the VPN runbook, [1] the
 * plain ../, [2] the four dots, [3] the double encoding (Naive), [4] and [5] the two bypasses under Fixed.
 */
const VPN: Step["shows"] & object = { selector: "pre.document", text: /VPN setup/ };
const NO_RUNBOOK: Step["shows"] & object = { selector: "p.alert", text: /We couldn't find that runbook\./ };

/**
 * csrf-get: Erik signs in in the frame, then the Demo step's attacker pages open in it, in page order:
 * [0] the decoy (Vulnerable), [1] the decoy and [2] the no-referrer decoy (Naive), [3] the decoy
 * (Fixed). The decoy's note shows once its <img> has loaded, so the forged request has gone out before
 * the next step. Victim link [4] is the email's link under Fixed, which only asks.
 */
const ERIK: Step = { fill: { customer: "erik.lund", secret: "lingonberry-2021" }, submit: "button[type=submit]", shows: ERIK_IN };
const DECOY = (n: number): Step => ({ openAttacker: n, shows: { selector: "#thanks", text: /Thanks for visiting!/ } });
const EINVOICES_TO = (email: RegExp): Step => ({ goto: "account", shows: { selector: 'section[aria-label="E-invoices"] p', text: email } });
const ATTACKERS = /^E-invoices go to billing@nordvik-outlet\.example\.$/;
const ERIKS = /^E-invoices go to erik\.lund@nordvik\.example\.$/;

/**
 * csrf-auto-post: the Demo step's attacker pages, in page order: [0] the urlencoded decoy (Vulnerable),
 * [1] it and [2] the text/plain decoy (Naive), [3] and [4] the two under Fixed. The decoy's note shows
 * once its hidden frame has loaded the portal's answer, so the forged POST has been handled.
 */
const REFUNDS = 'section[aria-label="Refunds"] p';
const REFUNDS_TO = (iban: RegExp): Step => ({ goto: "account", shows: { selector: REFUNDS, text: iban } });
const ATTACKERS_IBAN = /^Refunds go to SE00 9999 8888 7777 6666 5555\.$/;
const ERIKS_IBAN = /^Refunds go to SE00 1111 2222 3333 4444 5555\.$/;

/**
 * csrf-token-unchecked: the Demo step's attacker pages, in page order: [0] the decoy with the copied
 * token (Vulnerable), [1] it and [2] the decoy without the field (Naive), [3] and [4] the two under
 * Fixed. Then Anna signs in in the frame (a new sign-in replaces Erik's cookie) and opens Shared with
 * you; `afterwards` runs the lesson's jar fences for the same mode: [1]/[2] Vulnerable, [4]/[5] Naive.
 */
const SHARING_FENCES = await demoFences("A01/csrf/unchecked-token.md");
const PEOPLE = 'section[aria-label="Sharing"] p';
const SHARING_TO = (who: RegExp): Step => ({ goto: "account/sharing", shows: { selector: PEOPLE, text: who } });
const WITH_ANNA = /^People who can see your invoices: anna\.berg\.$/;
const WITH_NOBODY = /^People who can see your invoices: nobody\.$/;
const ANNA_SHARED: Step[] = [{ goto: "login", shows: { selector: "h1", text: /Sign in/ } }, ANNA, { goto: "shared", shows: { selector: "h1", text: /^Shared with you$/ } }];
const ERIKS_SHARED = /^Erik Lund shares 3 invoices with you$/;
const ERIKS_NUMBERS = /^NV-2021-0187\nNV-2021-0144\nNV-2021-0101$/m;

/**
 * open-redirect: the Demo step's victim links, in page order: [0] the email link (Vulnerable), [1] it
 * and [2] the backslash link (Naive), [3] and [4] the two under Fixed. Erik signs in on the portal's
 * real sign-in; where `next` lets the redirect out, he lands on the look-alike (its address in the bar)
 * and signs in again, and the look-alike sends him on to his invoices.
 */
const SIGN_IN_PAGE: Step["shows"] & object = { selector: "h1", text: /^Sign in to the customer portal$/ };
const OPEN_EMAIL_LINK = (n: number): Step => ({ openLink: n, shows: SIGN_IN_PAGE });
const PHISHED = (mode: string): Step => ({
  fill: { customer: "erik.lund", secret: "lingonberry-2021" },
  submit: "button[type=submit]",
  address: `${ORIGINS.collector}/phish/portal/${mode}`,
  shows: { selector: "p.alert", text: /Your session timed out for security reasons/ },
});
const ERIKS_CREDENTIALS = (mode: string) => new RegExp(`POST /phish/portal/${mode} customer=erik\\.lund&secret=lingonberry-2021$`, "m");

/** One table for the A01 lessons: each variant task adds its rows. Every case starts from the seed. */
const CASES: A01Case[] = [
  {
    variant: "idor-invoice-id",
    target: "portal",
    mode: "vulnerable",
    steps: [ANNA, { goto: "invoices/4", shows: { selector: "main", text: /Anna Berg, Malmo/ } }, { goto: "invoices/1", shows: { selector: "main", text: /Erik Lund/ } }],
    landing: { selector: "main", text: /Billed to Erik Lund, Uppsala/ },
  },
  {
    variant: "idor-invoice-id",
    target: "portal",
    mode: "naive",
    steps: [ANNA, { goto: "invoices/1", shows: { selector: "main", text: /couldn't find/ } }, { goto: "invoices/1/print", shows: { selector: "main", text: /Erik Lund/ } }],
    landing: { selector: "main.print", text: /Billed to Erik Lund, Uppsala/ },
  },
  {
    variant: "idor-invoice-id",
    target: "portal",
    mode: "fixed",
    steps: [ANNA, { goto: "invoices/1", shows: { selector: "main", text: /couldn't find/ } }, { goto: "invoices/1/print", shows: { selector: "main", text: /couldn't find/ } }],
    landing: { selector: "main", text: /couldn't find/ },
    absent: ["text=Erik Lund"],
  },
  {
    variant: "idor-uuid-leak",
    target: "portal",
    mode: "vulnerable",
    steps: [ANNA_OVERVIEW, { goto: `invoice/${ERIKS_UUID}`, shows: { selector: "main", text: /Erik Lund/ } }],
    landing: { selector: "main", text: /Billed to Erik Lund, Uppsala/ },
  },
  {
    variant: "idor-uuid-leak",
    target: "portal",
    mode: "naive",
    steps: [ANNA_OVERVIEW, { goto: "api/invoices?status=open&customer=2", plain: true, shows: { selector: "body", text: /"customer_id":2/ } }],
    landing: { selector: "body", text: new RegExp(`"public_id":"${ERIKS_UUID}"`) },
  },
  {
    variant: "idor-uuid-leak",
    target: "portal",
    mode: "fixed",
    steps: [ANNA_OVERVIEW, { goto: `invoice/${ERIKS_UUID}`, shows: { selector: "main", text: /couldn't find/ } }],
    landing: { selector: "main", text: /couldn't find/ },
    absent: ["text=Erik Lund"],
  },
  {
    variant: "horizontal-password",
    target: "portal",
    mode: "vulnerable",
    attacker: { run: [HORIZONTAL[0]!, HORIZONTAL[2]!], prints: PASSWORD_CHANGED },
    steps: [ANNA, PASSWORD_PAGE, ...ERIK_WITH("taken-over-1", ERIK_IN)],
    landing: ERIK_IN,
  },
  {
    variant: "horizontal-password",
    target: "portal",
    mode: "naive",
    attacker: { run: [HORIZONTAL[5]!, HORIZONTAL[7]!], prints: PASSWORD_CHANGED },
    steps: [ANNA, PASSWORD_PAGE, ...ERIK_WITH("taken-over-2", ERIK_IN)],
    landing: ERIK_IN,
  },
  {
    variant: "horizontal-password",
    target: "portal",
    mode: "fixed",
    // The naive fences against Fixed: the change goes to Anna's own account, so she signs in with taken-over-2.
    attacker: { run: [HORIZONTAL[5]!, HORIZONTAL[7]!].map((f) => f.replaceAll("/naive/", "/fixed/")), prints: PASSWORD_CHANGED },
    steps: [{ ...ANNA, fill: { customer: "anna.berg", secret: "taken-over-2" } }, PASSWORD_PAGE, ...ERIK_WITH("taken-over-2", REFUSED)],
    landing: REFUSED,
    absent: ["text=Welcome back, erik.lund"],
    trace: [/WHERE id = \$1/],
  },
  {
    variant: "vertical-admin-api",
    target: "portal",
    mode: "vulnerable",
    attacker: { run: [VERTICAL[0]!, VERTICAL[2]!], prints: MARKED_PAID },
    steps: [ANNA, { goto: "invoices", shows: ANNAS_BADGE(/paid/) }],
    landing: ANNAS_BADGE(/paid/),
  },
  {
    variant: "vertical-admin-api",
    target: "portal",
    mode: "naive",
    attacker: { run: [VERTICAL[4]!, VERTICAL[6]!], prints: MARKED_PAID },
    steps: [ANNA, { goto: "invoices", shows: ANNAS_BADGE(/paid/) }],
    landing: ANNAS_BADGE(/paid/),
  },
  {
    variant: "vertical-admin-api",
    target: "portal",
    mode: "fixed",
    // The lesson's Fixed fences (after the reset beforeEach does): the `api/Admin/` request meets the
    // route's own role check. The marker in the query tells this test's trace note from earlier ones.
    attacker: { run: [VERTICAL[7]!, VERTICAL[8]!, `${VERTICAL[9]!}?run=${RUN}`], prints: /^\{"error":"Admins only\."\}\n\{"error":"Admins only\."\}$/m },
    steps: [ANNA, { goto: "invoices", shows: ANNAS_BADGE(/open/) }],
    landing: ANNAS_BADGE(/open/),
    trace: [new RegExp(`role check: POST /api/Admin/invoices/NV-2021-0192/paid\\?run=${RUN}: anna\\.berg is a customer → refused`)],
  },
  {
    variant: "vertical-admin-api",
    target: "portal",
    mode: "vulnerable",
    name: "the admin marks an invoice paid",
    steps: [
      { fill: { customer: "admin", secret: "nordvik-admin-demo-only" }, submit: "button[type=submit]", shows: { selector: ".greeting", text: /Welcome back, admin/ } }, // secret-scan:allow
      { goto: "admin/invoices", shows: { selector: "h1", text: /Open invoices/ } },
      { submit: 'button[data-mark-paid="NV-2021-0187"]', shows: { selector: 'tr:has-text("NV-2021-0187") .badge', text: /paid/ } },
    ],
    landing: { selector: "[data-office-status]", text: /NV-2021-0187 is marked paid\./ },
  },
  {
    variant: "missing-function-check",
    target: "portal",
    mode: "vulnerable",
    steps: [ANNA, { goto: "admin/customers/export", shows: EXPORT_TABLE }],
    landing: { selector: "table.export", text: /erik\.lund@nordvik\.example/ },
  },
  {
    variant: "missing-function-check",
    target: "portal",
    mode: "naive",
    steps: [ANNA, { goto: "admin/customers/export", shows: NO_ACCESS }, { goto: `admin/customers/export?key=${EXPORT_KEY}`, shows: EXPORT_TABLE }],
    landing: { selector: "table.export", text: /erik\.lund@nordvik\.example/ },
  },
  {
    variant: "missing-function-check",
    target: "portal",
    mode: "fixed",
    steps: [ANNA, { goto: "admin/customers/export", shows: NO_ACCESS }, { goto: `admin/customers/export?key=${EXPORT_KEY}`, shows: NO_ACCESS }],
    landing: NO_ACCESS,
    absent: ["text=erik.lund@nordvik.example", 'nav a:has-text("Export customers")'],
  },
  {
    variant: "missing-function-check",
    target: "portal",
    mode: "fixed",
    name: "the admin opens the export from the back office",
    steps: [
      { fill: { customer: "admin", secret: "nordvik-admin-demo-only" }, submit: "button[type=submit]", shows: { selector: ".greeting", text: /Welcome back, admin/ } }, // secret-scan:allow
      { submit: 'nav a:has-text("Export customers")', shows: EXPORT_TABLE },
    ],
    landing: { selector: "table.export tbody", text: /lars\.holm@nordvik\.example/ },
  },
  {
    variant: "missing-function-check",
    target: "portal",
    mode: "vulnerable",
    name: "the admin's menu adds Export customers to My invoices",
    steps: [
      { fill: { customer: "admin", secret: "nordvik-admin-demo-only" }, submit: "button[type=submit]", shows: { selector: ".greeting", text: /Welcome back, admin/ } }, // secret-scan:allow
      { goto: "invoices", shows: { selector: 'nav[aria-label="Portal"]', text: /Export customers/ } },
    ],
    landing: { selector: 'nav[aria-label="Portal"]', text: /Export customers/ },
  },
  {
    variant: "forced-browsing",
    target: "portal",
    mode: "vulnerable",
    steps: [{ goto: "reports/", shows: { selector: "h1", text: /Index of \/reports\// } }, { goto: REPORT, plain: true, shows: ERIK_IN_REPORT }],
    landing: ERIK_IN_REPORT,
  },
  {
    variant: "forced-browsing",
    target: "portal",
    mode: "naive",
    steps: [{ goto: "reports/", shows: NOT_FOUND }, { goto: REPORT, plain: true, shows: ERIK_IN_REPORT }],
    landing: ERIK_IN_REPORT,
  },
  {
    variant: "forced-browsing",
    target: "portal",
    mode: "fixed",
    steps: [ANNA, { goto: "reports/", shows: NOT_FOUND }, { goto: REPORT, shows: NOT_FOUND }],
    landing: NOT_FOUND,
    absent: ["text=erik.lund@nordvik.example"],
  },
  {
    variant: "mass-assignment",
    target: "portal",
    mode: "vulnerable",
    attacker: { run: [MASS[0]!, MASS[1]!], prints: SAVED },
    steps: [ANNA_IN_OFFICE],
    landing: ANNA_ADMIN,
  },
  {
    variant: "mass-assignment",
    target: "portal",
    mode: "naive",
    attacker: { run: [MASS[5]!, MASS[7]!], prints: SAVED },
    steps: [ANNA_IN_OFFICE],
    landing: ANNA_ADMIN,
  },
  {
    variant: "mass-assignment",
    target: "portal",
    mode: "fixed",
    attacker: { run: [MASS[10]!, MASS[11]!, MASS[12]!], prints: /^\{"error":"Unexpected field: role\."\}\n\{"error":"Unexpected field: ROLE\."\}$/m },
    steps: [ANNA],
    landing: { selector: "h1", text: /Welcome back, anna\.berg/ },
    absent: [".greeting", 'nav[aria-label="Back office"]'],
  },
  {
    variant: "mass-assignment",
    target: "portal",
    mode: "vulnerable",
    name: "Anna saves her city on the Account page",
    steps: [
      ANNA,
      { submit: 'nav a:has-text("Account")', shows: { selector: "h1", text: /Profile/ } },
      { fill: { city: "Lund" }, submit: "button[type=submit]", shows: { selector: "[data-profile-status]", text: /Your profile has been saved\./ } },
    ],
    landing: { selector: "[data-profile-status]", text: /Your profile has been saved\./ },
  },
  {
    variant: "path-traversal",
    target: "intranet",
    mode: "vulnerable",
    steps: [{ openLink: 0, shows: TRAVEL }, { openLink: 1, shows: PASSWD }],
    landing: PASSWD,
  },
  {
    variant: "path-traversal",
    target: "intranet",
    mode: "naive",
    steps: [{ openLink: 1, shows: { selector: "p.alert", text: /Only policy documents \(\.txt\) can be opened\./ } }, { openLink: 2, shows: SALARIES }],
    landing: SALARIES,
  },
  {
    variant: "path-traversal",
    target: "intranet",
    mode: "fixed",
    // A document between the two refusals: two pages in a row with the same alert would let the
    // second step's check pass on the first page.
    steps: [{ openLink: 3, shows: NO_DOCUMENT }, { openLink: 0, shows: TRAVEL }, { openLink: 4, shows: NO_DOCUMENT }],
    landing: NO_DOCUMENT,
    absent: ["pre.document", "text=Viktor Strand"],
  },
  {
    variant: "path-traversal",
    target: "intranet",
    mode: "fixed",
    name: "staff open a policy from the list",
    steps: [
      { goto: "hr/policies", shows: { selector: "h1", text: /Policies/ } },
      { submit: 'ul.documents a:has-text("Holiday calendar 2026")', shows: { selector: "pre.document", text: /Midsummer Eve/ } },
    ],
    landing: { selector: 'ul.documents a[aria-current="page"]', text: /Holiday calendar 2026/ },
  },
  {
    variant: "path-traversal-filter",
    target: "intranet",
    mode: "vulnerable",
    steps: [{ openLink: 0, shows: VPN }, { openLink: 1, shows: NO_RUNBOOK }, { openLink: 2, shows: PASSWD }],
    landing: PASSWD,
  },
  {
    variant: "path-traversal-filter",
    target: "intranet",
    mode: "naive",
    steps: [{ openLink: 2, shows: NO_RUNBOOK }, { openLink: 3, shows: PASSWD }],
    landing: PASSWD,
  },
  {
    variant: "path-traversal-filter",
    target: "intranet",
    mode: "fixed",
    // A runbook between the two refusals, as in path-traversal's Fixed case.
    steps: [{ openLink: 4, shows: NO_RUNBOOK }, { openLink: 0, shows: VPN }, { openLink: 5, shows: NO_RUNBOOK }],
    landing: NO_RUNBOOK,
    absent: ["pre.document", "text=root:x:"],
  },
  {
    variant: "path-traversal-filter",
    target: "intranet",
    mode: "fixed",
    name: "staff open a runbook from the list",
    steps: [
      { goto: "it/runbooks", shows: { selector: "h1", text: /Runbooks/ } },
      { submit: 'ul.documents a:has-text("Printer reset")', shows: { selector: "pre.document", text: /Clear print queue/ } },
    ],
    landing: { selector: 'ul.documents a[aria-current="page"]', text: /Printer reset/ },
  },
  {
    variant: "csrf-get",
    target: "portal",
    mode: "vulnerable",
    steps: [ERIK, DECOY(0), EINVOICES_TO(ATTACKERS)],
    landing: { selector: 'section[aria-label="E-invoices"] p', text: ATTACKERS },
  },
  {
    variant: "csrf-get",
    target: "portal",
    mode: "naive",
    steps: [ERIK, DECOY(1), EINVOICES_TO(ERIKS), DECOY(2), EINVOICES_TO(ATTACKERS)],
    landing: { selector: 'section[aria-label="E-invoices"] p', text: ATTACKERS },
  },
  {
    variant: "csrf-get",
    target: "portal",
    mode: "fixed",
    steps: [ERIK, DECOY(3), EINVOICES_TO(ERIKS), { openLink: 4, shows: { selector: "h1", text: /^Send your e-invoices to billing@nordvik-outlet\.example\?$/ } }],
    landing: { selector: "form button[type=submit]", text: /^Confirm$/ },
  },
  {
    variant: "csrf-get",
    target: "portal",
    mode: "fixed",
    name: "Erik saves a new address with the Account page's own form",
    steps: [
      ERIK,
      { submit: 'nav a:has-text("Account")', shows: { selector: 'section[aria-label="E-invoices"] p', text: ERIKS } },
      { fill: { email: "erik.invoices@nordvik.example" }, submit: 'section[aria-label="E-invoices"] button[type=submit]', shows: { selector: 'section[aria-label="E-invoices"] p', text: /^E-invoices go to erik\.invoices@nordvik\.example\.$/ } },
    ],
    landing: { selector: 'section[aria-label="E-invoices"] p', text: /erik\.invoices@nordvik\.example/ },
  },
  {
    variant: "csrf-auto-post",
    target: "portal",
    mode: "vulnerable",
    steps: [ERIK, DECOY(0), REFUNDS_TO(ATTACKERS_IBAN)],
    landing: { selector: REFUNDS, text: ATTACKERS_IBAN },
  },
  {
    variant: "csrf-auto-post",
    target: "portal",
    mode: "naive",
    steps: [ERIK, DECOY(1), REFUNDS_TO(ERIKS_IBAN), DECOY(2), REFUNDS_TO(ATTACKERS_IBAN)],
    landing: { selector: REFUNDS, text: ATTACKERS_IBAN },
  },
  {
    variant: "csrf-auto-post",
    target: "portal",
    mode: "fixed",
    steps: [ERIK, DECOY(3), DECOY(4), REFUNDS_TO(ERIKS_IBAN)],
    landing: { selector: REFUNDS, text: ERIKS_IBAN },
  },
  {
    variant: "csrf-auto-post",
    target: "portal",
    mode: "fixed",
    name: "Erik saves a new refund account with the Account page's own form",
    steps: [
      ERIK,
      { submit: 'nav a:has-text("Account")', shows: { selector: REFUNDS, text: ERIKS_IBAN } },
      { fill: { iban: "SE00 1111 2222 3333 4444 0000" }, submit: 'section[aria-label="Refunds"] button[type=submit]', shows: { selector: REFUNDS, text: /^Refunds go to SE00 1111 2222 3333 4444 0000\.$/ } },
    ],
    landing: { selector: REFUNDS, text: /SE00 1111 2222 3333 4444 0000/ },
  },
  {
    variant: "csrf-token-unchecked",
    target: "portal",
    mode: "vulnerable",
    steps: [ERIK, SHARING_TO(WITH_NOBODY), DECOY(0), SHARING_TO(WITH_ANNA), ...ANNA_SHARED],
    landing: { selector: "h2.owner", text: ERIKS_SHARED },
    afterwards: { run: [SHARING_FENCES[1]!, SHARING_FENCES[2]!], prints: ERIKS_NUMBERS },
  },
  {
    variant: "csrf-token-unchecked",
    target: "portal",
    mode: "naive",
    steps: [ERIK, DECOY(1), SHARING_TO(WITH_NOBODY), DECOY(2), SHARING_TO(WITH_ANNA), ...ANNA_SHARED],
    landing: { selector: "h2.owner", text: ERIKS_SHARED },
    afterwards: { run: [SHARING_FENCES[4]!, SHARING_FENCES[5]!], prints: ERIKS_NUMBERS },
  },
  {
    variant: "csrf-token-unchecked",
    target: "portal",
    mode: "fixed",
    steps: [ERIK, DECOY(3), DECOY(4), SHARING_TO(WITH_NOBODY), ...ANNA_SHARED],
    landing: { selector: "main p.muted", text: /^Nobody shares their invoices with you yet\.$/ },
    absent: ["h2.owner", "text=NV-2021-0101"],
  },
  {
    variant: "csrf-token-unchecked",
    target: "portal",
    mode: "fixed",
    name: "Erik shares his invoices with Anna with his own Sharing form",
    steps: [
      ERIK,
      { submit: 'nav a:has-text("Account")', shows: { selector: PEOPLE, text: WITH_NOBODY } },
      { submit: 'a:has-text("Manage sharing")', shows: { selector: "h1", text: /^Sharing$/ } },
      { fill: { username: "anna.berg" }, submit: 'section[aria-label="Sharing"] button[type=submit]', shows: { selector: PEOPLE, text: WITH_ANNA } },
      ...ANNA_SHARED,
    ],
    landing: { selector: "h2.owner", text: ERIKS_SHARED },
  },
  {
    variant: "open-redirect",
    target: "portal",
    mode: "vulnerable",
    steps: [OPEN_EMAIL_LINK(0), PHISHED("vulnerable"), { ...ERIK, address: `${ORIGINS.portal}/v/open-redirect/vulnerable/invoices` }],
    landing: ERIK_IN,
    collector: { matches: [ERIKS_CREDENTIALS("vulnerable")] },
  },
  {
    variant: "open-redirect",
    target: "portal",
    mode: "naive",
    steps: [
      OPEN_EMAIL_LINK(1),
      { ...ERIK, address: `${ORIGINS.portal}/v/open-redirect/naive/invoices` },
      OPEN_EMAIL_LINK(2),
      PHISHED("naive"),
      { ...ERIK, address: `${ORIGINS.portal}/v/open-redirect/naive/invoices` },
    ],
    landing: ERIK_IN,
    collector: { matches: [ERIKS_CREDENTIALS("naive")] },
  },
  {
    variant: "open-redirect",
    target: "portal",
    mode: "fixed",
    steps: [
      OPEN_EMAIL_LINK(3),
      { ...ERIK, address: `${ORIGINS.portal}/v/open-redirect/fixed/invoices` },
      OPEN_EMAIL_LINK(4),
      { ...ERIK, address: `${ORIGINS.portal}/v/open-redirect/fixed/invoices` },
    ],
    landing: ERIK_IN,
    collector: { none: /\/phish\// },
  },
  {
    variant: "open-redirect",
    target: "portal",
    mode: "vulnerable",
    name: "a link from the naive part opens this mode's look-alike",
    // CR6: the naive part's backslash link, opened on Vulnerable, names /phish/portal/vulnerable.
    steps: [OPEN_EMAIL_LINK(2), PHISHED("vulnerable"), { ...ERIK, address: `${ORIGINS.portal}/v/open-redirect/vulnerable/invoices` }],
    landing: ERIK_IN,
    collector: { matches: [ERIKS_CREDENTIALS("vulnerable")] },
  },
];

// The lessons change portal rows (passwords, roles, statuses, settings, delegates): never rely on test order.
test.beforeEach(resetA01Portal);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const mark = `m${Date.now()}x${width}`;
      const marked = (s: string) => s.replaceAll(RUN, mark);
      const cc = c.variant === "idor-uuid-leak" ? withUuid(c, await eriksUuid()) : c;
      if (c.attacker) {
        const r = await inAttacker(c.attacker.run.map(marked));
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.attacker.prints);
      }
      await play(page, { ...cc, ...(c.trace ? { trace: c.trace.map((t) => new RegExp(marked(t.source), t.flags)) } : {}) });
      if (c.afterwards) {
        const r = await inAttacker(c.afterwards.run);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.afterwards.prints);
      }
    });
  }
}

// The one redirect the gateway alone stops: Vulnerable's sign-in may send the frame to any collector
// page, but only /csrf/ and /phish/ may be framed by the presenter. Its loot page at / sends
// frame-ancestors 'none', so the frame loads nothing of it.
test("open-redirect: a redirect from the portal to the collector's / loads nothing in the Victim frame", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/v/open-redirect?step=2");
  const iframe = page.locator("iframe[data-victim]");
  const frame = page.frameLocator("iframe[data-victim]");
  const login = `${ORIGINS.portal}/v/open-redirect/vulnerable/login?next=${ORIGINS.collector}/`;
  await iframe.evaluate((f, src) => ((f as HTMLIFrameElement).src = src), login);
  await expect(page.locator("[data-victim-address]")).toHaveText(login);
  await frame.locator("[name=customer]").fill("erik.lund");
  await frame.locator("[name=secret]").fill("lingonberry-2021");
  const loot = page.waitForResponse((r) => r.url() === `${ORIGINS.collector}/`);
  await frame.locator("button[type=submit]").click();
  // The redirect really went there, and the gateway answered with its frame-ancestors.
  const res = await loot;
  expect(res.status()).toBe(200);
  expect(res.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  // The frame is there; once it has left the portal's sign-in, it holds the browser's error page or
  // anything but the loot page.
  const content = await (await iframe.elementHandle())?.contentFrame();
  expect(content, "the Victim frame exists").toBeTruthy();
  await expect
    .poll(() => content!.url().startsWith("chrome-error://") || !content!.url().startsWith(`${ORIGINS.portal}/`), { message: "the frame leaves the sign-in" })
    .toBe(true);
  expect(content!.url()).not.toBe(`${ORIGINS.collector}/`);
  // Neither the loot page (its <title> is "Loot", its lines a <pre>) nor any other page is in the frame.
  await expect(frame.locator("title", { hasText: "Loot" })).toHaveCount(0);
  await expect(frame.locator("pre, h1, main")).toHaveCount(0);
});

test("the A01 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
