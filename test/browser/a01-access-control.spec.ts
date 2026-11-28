import { expect, test } from "@playwright/test";
import { portalSql, resetA01Portal } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { Case, Step } from "./victim-cases.ts";

/** Signs in on the portal's login page as Anna, the attacker of the A01 lessons; she lands on My invoices. */
const ANNA: Step = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, anna\.berg/ } };

/** In idor-uuid-leak a sign-in lands on the Overview, whose widget lists Anna's one open invoice. */
const ANNA_OVERVIEW: Step = { ...ANNA, shows: { selector: "ul.open-invoices", text: /NV-2021-0192/ } };
/** Erik's open invoice's UUID, read from the database (the seed generates it, and Reset keeps it). */
const ERIKS_UUID = (await portalSql("SELECT public_id FROM invoices WHERE number = 'NV-2021-0187'")).trim();

/** One table for the A01 lessons: each variant task adds its rows. Every case starts from the seed. */
const CASES: Case[] = [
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
];

// The lessons change portal rows (passwords, roles, statuses, settings, delegates): never rely on test order.
test.beforeEach(resetA01Portal);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await play(page, c);
    });
  }
}

test("the A01 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
