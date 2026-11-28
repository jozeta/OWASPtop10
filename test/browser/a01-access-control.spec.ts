import { expect, test } from "@playwright/test";
import { demoFences, inAttacker, portalSql, resetA01Portal } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { Case, Step } from "./victim-cases.ts";

/** A case, and the lesson's attacker-terminal fences to run (in one shell) before its steps. */
type A01Case = Case & { attacker?: string[] };

/** Signs in on the portal's login page as Anna, the attacker of the A01 lessons; she lands on My invoices. */
const ANNA: Step = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, anna\.berg/ } };

/** In idor-uuid-leak a sign-in lands on the Overview, whose widget lists Anna's one open invoice. */
const ANNA_OVERVIEW: Step = { ...ANNA, shows: { selector: "ul.open-invoices", text: /NV-2021-0192/ } };
/** Erik's open invoice's UUID, read from the database (the seed generates it, and Reset keeps it). */
const ERIKS_UUID = (await portalSql("SELECT public_id FROM invoices WHERE number = 'NV-2021-0187'")).trim();

/**
 * horizontal-password's fences: [0] Anna's jar sign-in, [2] the change through the hidden field,
 * [5] and [6] the naive sign-in and the change with Anna's current password (to taken-over-2).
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
    attacker: [HORIZONTAL[0]!, HORIZONTAL[2]!],
    steps: [ANNA, PASSWORD_PAGE, ...ERIK_WITH("taken-over-1", ERIK_IN)],
    landing: ERIK_IN,
  },
  {
    variant: "horizontal-password",
    target: "portal",
    mode: "naive",
    attacker: [HORIZONTAL[5]!, HORIZONTAL[6]!],
    steps: [ANNA, PASSWORD_PAGE, ...ERIK_WITH("taken-over-2", ERIK_IN)],
    landing: ERIK_IN,
  },
  {
    variant: "horizontal-password",
    target: "portal",
    mode: "fixed",
    // The naive fences against Fixed: the change goes to Anna's own account, so she signs in with taken-over-2.
    attacker: [HORIZONTAL[5]!, HORIZONTAL[6]!].map((f) => f.replaceAll("/naive/", "/fixed/")),
    steps: [{ ...ANNA, fill: { customer: "anna.berg", secret: "taken-over-2" } }, PASSWORD_PAGE, ...ERIK_WITH("taken-over-2", REFUSED)],
    landing: REFUSED,
    absent: ["text=Welcome back, erik.lund"],
    trace: [/WHERE id = \$1/],
  },
];

// The lessons change portal rows (passwords, roles, statuses, settings, delegates): never rely on test order.
test.beforeEach(resetA01Portal);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      if (c.attacker) {
        const r = await inAttacker(c.attacker);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(/^Your password has been changed\.$/m);
      }
      await play(page, c);
    });
  }
}

test("the A01 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
