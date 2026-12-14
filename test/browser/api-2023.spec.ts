import { expect, test } from "@playwright/test";
import { demoFence, inAttacker, requireService, resetSmsLesson, smsBilled } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Case, Step } from "./victim-cases.ts";

// The API Security lab's own lessons in the Victim pane: each case runs the mode's attacker fences first (if any), then
// plays its steps in the Victim frame, checks the landing page, and that no page needs scrolling at the two stage sizes.

const SMS = "API4-2023/resource-consumption/sms-cost-amplification.md";
/** The admin signs in on the portal's login page and lands in the back office. */
const ADMIN: Step = { fill: { customer: "admin", secret: "nordvik-admin-demo-only" }, submit: "button[type=submit]", shows: { selector: "main", text: /Open invoices/ } }; // secret-scan:allow
const bill = (text: RegExp): Step["shows"] & object => ({ selector: "main", text });

/**
 * sms-cost-amplification's Victim links, in page order: [0] and [1] the bill before and after Vulnerable's loop, [2]
 * Naive's bill, [3] Fixed's. `loops` are the mode's attacker fences, by what they print.
 */
const CASES: Array<Case & { loops: Array<[RegExp, string[]]>; messages: number }> = [
  {
    variant: "sms-cost-amplification",
    target: "portal",
    mode: "vulnerable",
    loops: [[/\/vulnerable\/api\/sign-in\/sms/, ["250 202"]]],
    messages: 250,
    steps: [ADMIN, { openLink: 1, shows: bill(/Messaging costs[\s\S]*250 messages · 222\.50 SEK[\s\S]*Erik Lund\s*\+46701740606\s*250\s*222\.50 SEK/) }],
    landing: { selector: ".bill-summary", text: /^250 messages · 222\.50 SEK$/ },
    trace: [/sms: customer=erik\.lund → sent/],
  },
  {
    variant: "sms-cost-amplification",
    target: "portal",
    mode: "naive",
    loops: [
      [/\/naive\/api\/sign-in\/sms -H 'content-type: application\/json' -d/, ["5 202", "245 429"]],
      [/\/naive\/api\/sign-in\/sms .*X-Forwarded-For/, ["250 202"]],
    ],
    messages: 255,
    steps: [ADMIN, { openLink: 2, shows: bill(/255 messages · 226\.95 SEK[\s\S]*Erik Lund\s*\+46701740606\s*255/) }],
    landing: { selector: ".bill-summary", text: /^255 messages · 226\.95 SEK$/ },
    trace: [/sms: customer=erik\.lund → sent/],
  },
  {
    variant: "sms-cost-amplification",
    target: "portal",
    mode: "fixed",
    loops: [
      [/\/fixed\/api\/sign-in\/sms -H 'content-type: application\/json' -d/, ["3 202", "247 429"]],
      [/\/fixed\/api\/sign-in\/sms .*X-Forwarded-For/, ["250 429"]],
    ],
    messages: 3,
    steps: [ADMIN, { openLink: 3, shows: bill(/3 messages · 2\.67 SEK[\s\S]*Erik Lund\s*\+46701740606\s*3\s*2\.67 SEK/) }],
    landing: { selector: ".bill-summary", text: /^3 messages · 2\.67 SEK$/ },
    trace: [/sms: customer=erik\.lund → limited/],
  },
];

/**
 * shadow-api-version: the Victim pane shows only the API reference (every other step is a terminal step); its link is
 * the lesson's first [0]. The reference is the same page in every mode.
 */
const SHADOW: Case[] = (["vulnerable", "naive", "fixed"] as const).map((mode) => ({
  variant: "shadow-api-version",
  target: "portal",
  mode,
  steps: [{ openLink: 0, shows: { selector: "main", text: /Nordvik Customer API[\s\S]*GET \/api\/v2\/invoices\/\{id\}[\s\S]*March 2021: API v2 replaces API v1, which the Nordvik app 3\.x used\./ } }],
  landing: { selector: "main h1", text: /^Nordvik Customer API$/ },
}));

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) shows the mode's bill and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      test.setTimeout(240_000);
      await requireService("vendors");
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await resetSmsLesson();
      for (const [match, prints] of c.loops) {
        const r = await inAttacker([await demoFence(SMS, "attacker-terminal", match)], 120_000);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout.trim().split("\n").map((l) => l.trim())).toEqual(prints);
      }
      // The portal answers before it texts: the last text may still be on its way.
      await expect.poll(async () => (await smsBilled(c.mode)).messages, { timeout: 10_000 }).toBe(c.messages);
      await play(page, c);
    });
  }
}

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of SHADOW) {
    test(`${c.variant} (${c.mode}) shows the API reference and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, c);
    });
  }
}

test("the API case table is valid", () => {
  const all: Case[] = [...CASES, ...SHADOW];
  expect(new Set(all.map((c) => `${c.variant}/${c.mode}`)).size).toBe(all.length);
  for (const c of all) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined || s.openLink !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
