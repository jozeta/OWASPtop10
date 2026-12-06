import { expect, test } from "@playwright/test";
import { ORIGINS, demoFence, inAttacker, resetA08Shop } from "../stack/helpers.ts";
import { UNSIGNED_COOKIE_AGAIN, UNSIGNED_COOKIE_OFFICE, UNSIGNED_WEBHOOK_PAID } from "../stack/a08-payloads.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

// The A08 case table: one row per lesson mode, added by each lesson task (Tasks 4–9). A row may run the lesson's
// terminal fences first (the forged cookie, the curl, the npm publish, the Wi-Fi swap), plays its victim and
// victim-link steps in the Victim frame, checks the landing text, and that no page needs scrolling at 1280×800 and
// 1920×950. `before` puts the lesson's data back first (resetA08Shop, resetA08Portal, resetA08Intranet); a lesson
// that needs an a08 service calls requireServices([...]) there, so a stack started without the a08 profile fails
// loudly.

// unsigned-cookie: the mode's own stash fence forges the profile cookie, and the attacker's page (attacker-web fences in
// page order: 0 Vulnerable, 1 Naive plain, 2 Naive with the hash, 3 Fixed) sets it and opens the back office.
const UC = "A08/cookie-integrity/unsigned-role-cookie.md";
const ucStash = async (mode: string, sha: boolean) => ({
  run: [await demoFence(UC, "attacker-terminal", new RegExp(`use-cookie\\.py unsigned-cookie/${mode} .*'${sha ? " --sha256" : ""}\\)"$`))],
  prints: new RegExp(`^Stashed nordvik_profile for unsigned-cookie/${mode} `),
});
const UC_OFFICE = { selector: "main", text: new RegExp(`${UNSIGNED_COOKIE_OFFICE}[\\s\\S]*erik\\.lund@nordvik\\.example`) };
const UC_AGAIN = { selector: "main", text: new RegExp(UNSIGNED_COOKIE_AGAIN.replace(".", "\\.")) };
const ucLand = (mode: string, fence: number, refused: boolean) => ({
  openAttacker: fence,
  address: `${ORIGINS.shop}/v/unsigned-cookie/${mode}/${refused ? "login?again=1" : "admin"}`,
  shows: refused ? UC_AGAIN : UC_OFFICE,
});
const UC_WELCOME = { selector: "h1", text: /Welcome back, anna\.berg/ };
const UC_ANNA = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: UC_WELCOME }; // secret-scan:allow

// unsigned-webhook: the lesson's own curl pays order 1042 from the attacker box first (Vulnerable, or Naive's with the
// spoofed X-Forwarded-For), then Anna signs in in the Victim pane and her Orders page shows it paid.
const UW = "A08/webhooks/unsigned-payment-webhook.md";
const uwCurl = async (mode: string, spoof: boolean) => ({
  run: [await demoFence(UW, "attacker-terminal", new RegExp(`${spoof ? "X-Forwarded-For" : "Content-Type: application/json' -d"}.*/v/unsigned-webhook/${mode}/webhooks/payment$`))],
  prints: /^\{"received":true\}$/,
});
const UW_SIGNED_IN = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, anna\.berg/ } }; // secret-scan:allow
const UW_PAID = { selector: "main", text: new RegExp(`#1042[\\s\\S]*${UNSIGNED_WEBHOOK_PAID}`) };
const uwCase = async (mode: "vulnerable" | "naive", spoof: boolean): Promise<TerminalCase & { before?: () => Promise<void> }> => ({
  variant: "unsigned-webhook",
  target: "shop",
  mode,
  before: resetA08Shop,
  entryAddress: new RegExp(`^${ORIGINS.shop.replace(/[.]/g, "\\.")}/v/unsigned-webhook/${mode}/login$`),
  attacker: await uwCurl(mode, spoof),
  steps: [UW_SIGNED_IN, { goto: "orders", shows: UW_PAID }],
  landing: UW_PAID,
});

const CASES: (TerminalCase & { before?: () => Promise<void> })[] = [
  await uwCase("vulnerable", false),
  await uwCase("naive", true),
  { variant: "unsigned-cookie", target: "shop", mode: "vulnerable", before: resetA08Shop, attacker: await ucStash("vulnerable", false), steps: [ucLand("vulnerable", 0, false)], landing: UC_OFFICE },
  { variant: "unsigned-cookie", target: "shop", mode: "naive", name: "plain edit refused", before: resetA08Shop, attacker: await ucStash("naive", false), steps: [ucLand("naive", 1, true)], landing: UC_AGAIN, absent: ["table"] },
  { variant: "unsigned-cookie", target: "shop", mode: "naive", name: "hash recomputed", before: resetA08Shop, attacker: await ucStash("naive", true), steps: [ucLand("naive", 2, false)], landing: UC_OFFICE },
  { variant: "unsigned-cookie", target: "shop", mode: "fixed", before: resetA08Shop, attacker: await ucStash("fixed", true), steps: [ucLand("fixed", 3, true), UC_ANNA], landing: UC_WELCOME },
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

test("the A08 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
