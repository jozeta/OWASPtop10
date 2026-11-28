import { expect, test } from "@playwright/test";
import { ORIGINS } from "../stack/helpers.ts";

/**
 * One table for every A03 lesson after the first: each variant task adds its rows. A case plays its
 * steps in the Victim frame (type into fields, press a button, or open an address), then checks the
 * landing page, and that no page along the way needs scrolling at the two stage sizes.
 */
interface Case {
  variant: string;
  target: "shop" | "portal";
  mode: "vulnerable" | "naive" | "fixed";
  /** Each step runs in the Victim frame: fill fields (by name), click a submit control, or go to a path. */
  steps: Array<{ fill?: Record<string, string>; submit?: string; goto?: string }>;
  landing: { selector: string; text: RegExp };
}

const CASES: Case[] = [];

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`/v/${c.variant}?step=2`);
      // The panel is sticky: scroll it fully into view, as the presenter does on the Demo step.
      await page.evaluate(() => window.scrollTo(0, document.querySelector(".victim-panel")!.getBoundingClientRect().top + window.scrollY - 16));
      const iframe = page.locator("iframe[data-victim]");
      const frame = page.frameLocator("iframe[data-victim]");
      const overflow = () => frame.locator("html").evaluate((el) => el.scrollHeight - el.clientHeight);
      const origin = ORIGINS[c.target];

      // The page opens on Vulnerable's entry; switch the frame to this case's mode, same entry page.
      const opened = (await iframe.getAttribute("src")) ?? "";
      const entry = opened.split("/vulnerable/")[1] ?? "";
      await iframe.evaluate((f, src) => ((f as HTMLIFrameElement).src = src), `${origin}/v/${c.variant}/${c.mode}/${entry}`);
      for (const step of c.steps) {
        if (step.goto !== undefined) {
          await iframe.evaluate((f, src) => ((f as HTMLIFrameElement).src = src), `${origin}/v/${c.variant}/${c.mode}/${step.goto}`);
        }
        for (const [name, value] of Object.entries(step.fill ?? {})) await frame.locator(`[name=${name}]`).fill(value);
        if (step.submit !== undefined) await frame.locator(step.submit).first().click();
      }
      await expect(frame.locator(c.landing.selector).first()).toContainText(c.landing.text);
      expect(await overflow(), "the landing page fits the pane").toBeLessThanOrEqual(0);
    });
  }
}

test("the A03 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
});
