import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { demoFence, demoFences, inAttacker, resetA06Lodash, resetA06Portal, resetA06Shop } from "../stack/helpers.ts";
import { JQUERY_DEFACED, JQUERY_PAYLOADS, JQUERY_PRICE } from "../stack/a06-payloads.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Step, TerminalCase } from "./victim-cases.ts";

// The A06 case table: one row per lesson mode, added by each lesson task. A row may run the lesson's terminal fence
// first (the version finding, `/opt/tools/vulncheck.py`), plays its victim and victim-link steps in the Victim frame,
// checks the landing text, and that no page needs scrolling at 1280×800 and 1920×950. `before` puts the lesson's
// data back first (resetA06Shop, resetA06Lodash, resetA06Portal); a lesson that needs the converter calls
// requireService("converter") there, so a stack started without the a06 profile fails loudly.
//
// lodash-pollution: the Victim pane is Anna's own browser. Vulnerable's vulncheck names lodash 4.17.4; she signs in,
// imports {"__proto__":{"isAdmin":true}} on Account settings, and the back office opens for her.
const LODASH = "A06/server-libraries/lodash-merge.md";
const [LO_USER, LO_SECRET, LO_PROTO] = await demoFences(LODASH, "victim");
const LO_SIGN_IN: Step = { fill: { customer: LO_USER!, secret: LO_SECRET! }, submit: "form.stack-form button[type=submit]", shows: { selector: "h1", text: /Account settings/ } };
const loImport = (settings: string): Step => ({ fill: { settings }, submit: ".settings-form button[type=submit]", shows: { selector: "p.notice", text: /Settings imported\./ } });
const LO_OFFICE: Step = { goto: "admin", shows: { selector: "h1", text: /Back office · Customers/ } };
const lodashReset = async () => {
  await resetA06Portal();
  await resetA06Lodash();
};

// jquery-xss: the Victim pane is a visitor's browser on the product page. Vulnerable (jQuery 1.8.3): the review deep
// link alone rewrites the price. Naive (3.4.1): the link changes nothing, the plain review is refused, and Kinugawa's
// review, stored as it passed the allowlist, rewrites the price. Fixed (3.7.1): neither does; the review is an image
// with its alt text, and the seeded review's <b> is a real b element.
const JQUERY = "A06/client-libraries/jquery-html.md";
const [JQ_USER, JQ_SECRET] = await demoFences(JQUERY, "victim");
const JQ_DEFACED = new RegExp(JQUERY_DEFACED.replace(/\./g, "\\."));
const jqFrame = (page: Page) => page.frameLocator("iframe[data-victim]");
/** After the reviews have loaded (the deep link's code runs in the same callback), the price is still the price. */
const jqPriceStays = async (page: Page) => {
  await page.waitForTimeout(1_000);
  await expect(jqFrame(page).locator(".price")).toHaveText(JQUERY_PRICE);
};
const jqLink = (n: number, then?: (page: Page) => Promise<void>): Step => ({ openLink: n, shows: { selector: "ul.reviews", text: /Warm and soft\./ }, ...(then ? { then } : {}) });
const JQ_SIGN_IN: Step = { fill: { customer: JQ_USER!, secret: JQ_SECRET! }, submit: "form.review-form button[type=submit]", shows: { selector: "form.review-form", text: /Your review/ } };
const jqPost = (body: string, shows: Step["shows"] & object, then?: (page: Page) => Promise<void>): Step => ({ fill: { body }, submit: "form.review-form button[type=submit]", shows, ...(then ? { then } : {}) });

const CASES: (TerminalCase & { before?: () => Promise<void> })[] = [
  {
    variant: "lodash-pollution",
    target: "portal",
    mode: "vulnerable",
    before: lodashReset,
    attacker: { run: [await demoFence(LODASH, "attacker-terminal", "/vulnerable/")], prints: /^lodash 4\.17\.4 {2}\(page\)\n {2}CVE-2018-3721 /m },
    steps: [LO_SIGN_IN, loImport(LO_PROTO!), LO_OFFICE],
    landing: { selector: "main", text: /Back office · Customers[\s\S]*erik\.lund@nordvik\.example/ },
    trace: [/settings: imported keys __proto__/, /back office: opened by anna\.berg/],
  },
  {
    variant: "jquery-xss",
    target: "shop",
    mode: "vulnerable",
    before: resetA06Shop,
    attacker: { run: [await demoFence(JQUERY, "attacker-terminal", "/vulnerable/")], prints: /^jquery 1\.8\.3 {2}\(script \/static\/vendor\/jquery-1\.8\.3\.min\.js\)\n {2}CVE-2012-6708 /m },
    steps: [{ openLink: 0, shows: { selector: ".price", text: JQ_DEFACED } }],
    landing: { selector: ".price", text: JQ_DEFACED },
  },
  {
    variant: "jquery-xss",
    target: "shop",
    mode: "naive",
    before: resetA06Shop,
    attacker: { run: [await demoFence(JQUERY, "attacker-terminal", "/naive/")], prints: /^jquery 3\.4\.1 {2}\(script \/static\/vendor\/jquery-3\.4\.1\.min\.js\)\n {2}CVE-2020-11022 /m },
    steps: [
      jqLink(1, jqPriceStays),
      JQ_SIGN_IN,
      jqPost(JQUERY_PAYLOADS.tag, { selector: "p.alert", text: /Reviews may use bold, italics and pictures only\./ }, jqPriceStays),
      jqPost(JQUERY_PAYLOADS.kinugawa, { selector: ".price", text: JQ_DEFACED }),
    ],
    landing: { selector: ".price", text: JQ_DEFACED },
    trace: [/reviews: refused a review by anna\.berg/, /reviews: stored review \d+ by anna\.berg/],
  },
  {
    variant: "jquery-xss",
    target: "shop",
    mode: "fixed",
    before: resetA06Shop,
    steps: [
      jqLink(2, jqPriceStays),
      JQ_SIGN_IN,
      jqPost(JQUERY_PAYLOADS.kinugawa, { selector: "ul.reviews", text: /anna\.berg/ }, async (page) => {
        await expect(jqFrame(page).locator('ul.reviews img[alt="<x"]')).toHaveCount(1);
        await expect(jqFrame(page).locator("ul.reviews img[onerror]")).toHaveCount(0);
        await expect(jqFrame(page).locator("ul.reviews b")).toHaveText(["Warm and soft."]);
        await jqPriceStays(page);
      }),
    ],
    landing: { selector: ".price", text: new RegExp(`^${JQUERY_PRICE}$`) },
    trace: [/reviews: stored review \d+ by anna\.berg/],
  },
];

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      if (c.before) await c.before();
      if (c.attacker) {
        const r = await inAttacker(c.attacker.run, 10_000);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.attacker.prints);
      }
      await play(page, c);
      if (c.afterwards) {
        const r = await inAttacker(c.afterwards.run, 10_000);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.afterwards.prints);
      }
    });
  }
}

test("the A06 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
