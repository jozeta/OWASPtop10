import { expect, test } from "@playwright/test";
import { ORIGINS, shopSql } from "../stack/helpers.ts";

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
  steps: Array<{
    fill?: Record<string, string>;
    submit?: string;
    goto?: string;
    /** What the page shows once the step has loaded; the page is then checked for scrolling. */
    shows?: { selector: string; text: RegExp };
  }>;
  landing: { selector: string; text: RegExp };
}

const CASES: Case[] = [
  {
    variant: "sqli-error-based",
    target: "shop",
    mode: "vulnerable",
    steps: [{ fill: { order: "10014 AND extractvalue(1, concat(0x7e, version()))" }, submit: "button[type=submit]", shows: { selector: ".banner-error", text: /XPATH syntax error/ } }],
    landing: { selector: ".banner-error", text: /XPATH syntax error/ },
  },
  {
    variant: "sqli-error-based",
    target: "shop",
    mode: "fixed",
    steps: [{ fill: { order: "10014" }, submit: "button[type=submit]", shows: { selector: ".order-card", text: /Shipped/ } }],
    landing: { selector: ".order-card", text: /Shipped/ },
  },
  {
    variant: "sqli-union-enumeration",
    target: "shop",
    mode: "vulnerable",
    steps: [
      { fill: { q: "x' UNION SELECT username, 0, password_hash FROM users -- -" }, submit: "button[type=submit]", shows: { selector: ".results", text: /admin/ } },
      { submit: ".pager a", shows: { selector: ".results", text: /ida\.sund/ } },
    ],
    landing: { selector: ".results", text: /ida\.sund/ },
  },
  {
    variant: "sqli-union-enumeration",
    target: "shop",
    mode: "fixed",
    steps: [{ fill: { q: "wool" }, submit: "button[type=submit]", shows: { selector: ".results", text: /Wool blanket/ } }],
    landing: { selector: ".results", text: /Wool blanket/ },
  },
  {
    variant: "sqli-boolean-blind",
    target: "shop",
    mode: "vulnerable",
    steps: [
      { fill: { customer: "erik.lund' AND '1'='1" }, submit: "button[type=submit]", shows: { selector: ".check-result", text: /already taken/ } },
      { fill: { customer: "erik.lund' AND '1'='2" }, submit: "button[type=submit]", shows: { selector: ".check-result", text: /available/ } },
      { fill: { customer: "erik.lund' AND '1'='1" }, submit: "button[type=submit]", shows: { selector: ".check-result", text: /already taken/ } },
    ],
    landing: { selector: ".check-result", text: /already taken/ },
  },
  {
    variant: "sqli-boolean-blind",
    target: "shop",
    mode: "fixed",
    steps: [{ fill: { customer: "erik.lund' AND '1'='1" }, submit: "button[type=submit]", shows: { selector: ".check-result", text: /available/ } }],
    landing: { selector: ".check-result", text: /available/ },
  },
  {
    variant: "sqli-second-order",
    target: "shop",
    mode: "vulnerable",
    steps: [
      { fill: { customer: "admin' -- -", address: "mallory@example.com", secret: "x" }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, admin' -- -/ } },
      { goto: "account/password", shows: { selector: "h1", text: /Change your password/ } },
      { fill: { secret: "taken-over-2026" }, submit: "main form button", shows: { selector: ".check-result", text: /Your password has been changed/ } },
      { submit: "button.secondary", shows: { selector: "h1", text: /Sign in/ } },
      { fill: { customer: "admin", secret: "taken-over-2026" }, submit: "button[type=submit]", shows: { selector: ".greeting", text: /Welcome back, admin/ } },
    ],
    landing: { selector: ".greeting", text: /Welcome back, admin/ },
  },
  {
    variant: "sqli-second-order",
    target: "shop",
    mode: "fixed",
    steps: [
      { fill: { customer: "admin' -- -", address: "mallory@example.com", secret: "x" }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, admin' -- -/ } },
      { goto: "account/password", shows: { selector: "h1", text: /Change your password/ } },
      { fill: { secret: "taken-over-2026" }, submit: "main form button", shows: { selector: ".check-result", text: /Your password has been changed/ } },
    ],
    landing: { selector: ".check-result", text: /Your password has been changed/ },
  },
  {
    variant: "sqli-sqlmap",
    target: "shop",
    mode: "vulnerable",
    steps: [{ submit: ".cat-tabs a:has-text('Textiles')", shows: { selector: ".grid", text: /Wool blanket/ } }],
    landing: { selector: ".grid", text: /Wool blanket/ },
  },
  {
    variant: "nosqli-login-bypass",
    target: "shop",
    mode: "vulnerable",
    steps: [{ fill: { member: "anna.berg", code: '{"$ne": null}' }, submit: "button[type=submit]", shows: { selector: ".alert", text: /Wrong member name or code/ } }],
    landing: { selector: ".alert", text: /Wrong member name or code/ },
  },
  {
    variant: "nosqli-login-bypass",
    target: "shop",
    mode: "fixed",
    steps: [{ fill: { member: "erik.lund", code: "4821" }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, Erik Lund/ } }],
    landing: { selector: "h1", text: /Welcome back, Erik Lund/ },
  },
];

/** Sign-up leaves real rows (and a changed admin password) behind: put the seed back after each case. */
test.afterEach(() =>
  shopSql(
    "DELETE FROM users WHERE username NOT IN ('admin','erik.lund','anna.berg','sofia.nyman','lars.holm','maja.ek','nils.strand','ida.sund'); UPDATE users SET password_hash = MD5('nordvik-admin-demo-only') WHERE username = 'admin'",
  ),
);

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
      // The frame is on this mode's entry page: it must say so, and fit, before the first step.
      await expect(page.locator("[data-victim-address]")).toHaveText(`${origin}/v/${c.variant}/${c.mode}/${entry}`);
      await expect(frame.locator("main")).toBeVisible();
      expect(await overflow(), "the entry page fits the pane").toBeLessThanOrEqual(0);
      for (const [i, step] of c.steps.entries()) {
        if (step.goto !== undefined) {
          await iframe.evaluate((f, src) => ((f as HTMLIFrameElement).src = src), `${origin}/v/${c.variant}/${c.mode}/${step.goto}`);
          await expect(page.locator("[data-victim-address]")).toHaveText(`${origin}/v/${c.variant}/${c.mode}/${step.goto}`);
        }
        for (const [name, value] of Object.entries(step.fill ?? {})) await frame.locator(`[name=${name}]`).fill(value);
        if (step.submit !== undefined) await frame.locator(step.submit).first().click();
        // Every page a step reaches is checked, not only the last one.
        if (step.shows) await expect(frame.locator(step.shows.selector).first()).toContainText(step.shows.text);
        expect(await overflow(), `step ${i + 1} fits the pane`).toBeLessThanOrEqual(0);
      }
      await expect(frame.locator(c.landing.selector).first()).toContainText(c.landing.text);
      expect(await overflow(), "the landing page fits the pane").toBeLessThanOrEqual(0);
    });
  }
}

test("the A03 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
});
