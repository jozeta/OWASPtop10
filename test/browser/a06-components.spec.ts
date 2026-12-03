import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { compose, demoFence, demoFences, inAttacker, requireService, resetA06Lodash, resetA06Portal, resetA06Shop, waitHealthy } from "../stack/helpers.ts";
import { JQUERY_DEFACED, JQUERY_PAYLOADS, JQUERY_PRICE, SHELLSHOCK_CVES, SHELLSHOCK_ID, SHELLSHOCK_RUNS, SHELLSHOCK_VERSIONS } from "../stack/a06-payloads.ts";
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

// shellshock-cgi: the Victim pane is the attacker's own browser on the office network. The console's Status panel
// shows the mode's Bash; the terminal (the lesson's own fences) then shows what each mode's shell does with the
// classic payload: Vulnerable runs `id`, Naive and Fixed answer with the normal status.
const SHELLSHOCK = "A06/appliance-firmware/nas-shellshock.md";
const SS_MODES = ["vulnerable", "naive", "fixed"] as const;
const SS_PANEL = (mode: (typeof SS_MODES)[number]): RegExp => new RegExp(`^Fjordstore NAS-2400 · status\\s+Shell: GNU bash ${SHELLSHOCK_VERSIONS[mode].replace(/\./g, "\\.")}[\\s\\S]*Volume 1 `);
const SS_CASES: (TerminalCase & { before?: () => Promise<void> })[] = await Promise.all(
  SS_MODES.map(async (mode) => ({
    variant: "shellshock-cgi",
    target: "intranet" as const,
    mode,
    attacker: {
      run: [(await demoFence(SHELLSHOCK, "attacker-terminal", /vulncheck\.py .*\/vulnerable\//)).replace("/vulnerable/", `/${mode}/`)],
      prints: new RegExp(`^bash ${SHELLSHOCK_VERSIONS[mode].replace(/\./g, "\\.")}[\\d.]* {2}\\(page\\)\\n {2}${mode === "fixed" ? "no known advisories" : SHELLSHOCK_CVES[mode][0]}`, "m"),
    },
    steps: [{ openLink: 0, shows: { selector: "pre.fs-status", text: SS_PANEL(mode) } }],
    landing: { selector: "pre.fs-status", text: SS_PANEL(mode) },
    afterwards: {
      run: [(await demoFence(SHELLSHOCK, "attacker-terminal", /^curl -s -A '\(\) \{ :; \}; .*\/usr\/bin\/id' .*\/vulnerable\//)).replace("/vulnerable/", `/${mode}/`)],
      prints: SHELLSHOCK_RUNS[mode].classic ? new RegExp(`^${SHELLSHOCK_ID.replace(/[()]/g, "\\$&")}$`, "m") : /^Fjordstore NAS-2400 · status$/m,
    },
    trace: [/nas: console opened/],
  })),
);

// imagemagick-file-read: the steps are terminal steps (R14). The attacker box makes the tEXt image, signs Anna in and
// uploads it; then Anna's own browser (the Victim pane) signs in and her Account page shows the new 96×96 thumbnail.
const IMAGEMAGICK = "A06/image-processing/imagemagick-profile.md";
const IM_UPLOAD = await Promise.all([/png-profile\.py make ~\/avatar-vulnerable\.png/, /portal-login\.py imagemagick-file-read\/vulnerable/, /^curl .*vulnerable\/api\/avatar$/].map((m) => demoFence(IMAGEMAGICK, "attacker-terminal", m)));
const IM_SIGN_IN: Step = {
  fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, // secret-scan:allow
  submit: "form.stack-form button[type=submit]",
  shows: { selector: "h1", text: /Your account/ },
  then: async (page) => {
    const img = page.frameLocator("iframe[data-victim]").locator("img[data-avatar]");
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => [i.complete, i.naturalWidth, i.naturalHeight])).toEqual([true, 96, 96]);
  },
};

const CASES: (TerminalCase & { before?: () => Promise<void> })[] = [
  ...SS_CASES,
  {
    variant: "imagemagick-file-read",
    target: "portal",
    mode: "vulnerable",
    before: async () => {
      await requireService("converter");
      await resetA06Portal();
    },
    attacker: { run: IM_UPLOAD, prints: /^Profile picture updated\.$/m },
    steps: [IM_SIGN_IN],
    landing: { selector: "section.avatar-card", text: /Anna Berg[\s\S]*anna\.berg@nordvik\.example/ },
    trace: [/avatar: anna\.berg uploaded \d+ bytes; the thumbnail is \d+ bytes/],
  },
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

test("with the converter stopped, the imagemagick lesson's Victim pane says how to start it", async ({ page }) => {
  await requireService("converter");
  const stop = await compose("stop", "converter");
  expect(stop.code, stop.stderr).toBe(0);
  try {
    await page.goto("/v/imagemagick-file-read?step=2");
    await expect(page.getByText("The image converter isn't running.")).toBeVisible();
    await expect(page.locator('figure.cmd[aria-label="Command to start the image converter"] code')).toHaveText("docker compose --profile a06 up -d converter");
  } finally {
    expect((await compose("start", "converter")).code).toBe(0);
    await waitHealthy("converter", 120_000);
  }
});

test("the A06 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
