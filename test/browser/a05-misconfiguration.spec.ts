import { expect, test } from "@playwright/test";
import { demoFences } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Shows, Step, TerminalCase } from "./victim-cases.ts";

// The A05 case table: one row per lesson mode, added by each lesson task (Tasks 4 to 11). A row plays the
// lesson's victim, victim-link and attacker-web steps in the Victim frame, checks the landing text, and that no
// page needs scrolling at 1280×800 and 1920×950. Attacker pages are the real collector pages (Task 1's spike:
// Chromium's Local Network Access blocks fetches from pages a Playwright route fulfils).
// default-credentials: the Victim pane is the attacker's own browser on the office network. Vulnerable reads the
// vendor's guide and signs in beside it with the factory admin account, then opens HR's payslips; Naive's admin
// sign-in is refused, the technician's service account opens the same job; Fixed refuses both.
const FJORDPRINT = "A05/default-credentials/print-server.md";
const [FP_ADMIN, FP_ADMIN_SECRET, , , FP_SERVICE, FP_SERVICE_SECRET] = await demoFences(FJORDPRINT, "victim");
const [FP_GUIDE, FP_PAYSLIPS] = await demoFences(FJORDPRINT, "victim-link");
const fpSignIn = (account: string, secret: string, shows: Shows): Step => ({ fill: { account, secret }, submit: "button[type=submit]", shows });
const FP_REFUSED = { selector: "p.alert", text: /Wrong account name or password\./ };
const FP_PAYSLIP: Step = { goto: FP_PAYSLIPS!, shows: { selector: ".fp-paper", text: /Ingrid Sandberg · Chief executive officer · 98 500 SEK/ } };
const fpQueue = (who: RegExp): Shows => ({ selector: ".fp-who", text: who });

const CASES: TerminalCase[] = [
  {
    variant: "default-credentials",
    target: "intranet",
    mode: "vulnerable",
    steps: [{ goto: FP_GUIDE!, shows: { selector: ".fp-table", text: /service\s*fjordprint\s*Service technician/ } }, fpSignIn(FP_ADMIN!, FP_ADMIN_SECRET!, fpQueue(/Signed in as admin \(Administrator\)/)), FP_PAYSLIP],
    landing: { selector: ".fp-paper", text: /Nordvik AB · Payslip November 2021/ },
    trace: [/fjordprint: admin signed in with the factory password/],
  },
  {
    variant: "default-credentials",
    target: "intranet",
    mode: "naive",
    steps: [fpSignIn(FP_ADMIN!, FP_ADMIN_SECRET!, FP_REFUSED), fpSignIn(FP_SERVICE!, FP_SERVICE_SECRET!, fpQueue(/Signed in as service \(Service technician\)/)), FP_PAYSLIP],
    landing: { selector: ".fp-paper", text: /Maja Lindqvist · Accountant · 43 900 SEK/ },
    trace: [/fjordprint: sign-in refused for admin/, /fjordprint: service signed in with the factory password/],
  },
  {
    variant: "default-credentials",
    target: "intranet",
    mode: "fixed",
    steps: [fpSignIn(FP_ADMIN!, FP_ADMIN_SECRET!, FP_REFUSED), fpSignIn(FP_SERVICE!, FP_SERVICE_SECRET!, FP_REFUSED)],
    landing: FP_REFUSED,
    absent: [".fp-who"],
    trace: [/fjordprint: sign-in refused for service/],
  },
];

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, c);
    });
  }
}

test("the A05 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
