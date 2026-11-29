import { expect, test } from "@playwright/test";
import { demoFences, resetA10 } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

// The A10 case table: one row per lesson mode, added by each variant task (Anna signs in with the lesson's
// `victim` fences, submits its first URL fence and the landing page is asserted, at 1280×800 and 1920×950).
// The portal's pages (preview card, logo, webhook answer, import thanks) are the same in every lesson.
const CASES: TerminalCase[] = [];

// ssrf-link-preview: Anna signs in, pastes the lesson's link into a message and the preview card (or the
// refusal) is the real portal page. Vulnerable previews Nordvik Ops, Naive refuses .internal and previews it
// through the trailing dot, Fixed refuses both and previews the Fjallgear thread.
const PREVIEW = await demoFences("A10/internal-services/link-preview.md", "victim");
const [PREVIEW_USER, PREVIEW_SECRET, OPS, OPS_CUSTOMERS, , OPS_DOT, , THREAD] = PREVIEW;
const MESSAGES = { selector: "h1", text: /Message customer service/ };
const previewCase = (mode: "vulnerable" | "naive" | "fixed", name: string, link: string, shows: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-link-preview",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: PREVIEW_USER!, secret: PREVIEW_SECRET! }, submit: "button[type=submit]", shows: MESSAGES },
    { fill: { message: "Hello", link }, submit: "button[type=submit]", shows },
  ],
  landing: shows,
});
const OPS_CARD = { selector: ".link-card h2", text: /^Nordvik Ops$/ };
const FIXED_REFUSAL = { selector: "p.alert", text: /^We show previews for links to www\.fjallgear\.example and www\.ledgerly\.example\.$/ };
CASES.push(
  previewCase("vulnerable", "console", OPS!, OPS_CARD),
  previewCase("vulnerable", "customers", OPS_CUSTOMERS!, { selector: ".link-card", text: /erik\.lund@nordvik\.example/ }),
  previewCase("naive", "refused", OPS!, { selector: "p.alert", text: /^We do not preview internal addresses\.$/ }),
  previewCase("naive", "trailing dot", OPS_DOT!, OPS_CARD),
  previewCase("fixed", "console", OPS!, FIXED_REFUSAL),
  previewCase("fixed", "trailing dot", OPS_DOT!, FIXED_REFUSAL),
  previewCase("fixed", "allowed thread", THREAD!, { selector: ".link-card h2", text: /^Which winter boots for Abisko\?/ }),
);

// Stored logos, notices and the partner's logs are per mode (R11), but never rely on test order.
test.beforeEach(resetA10);
test.afterAll(resetA10);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await play(page, c);
    });
  }
}

test("the A10 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
