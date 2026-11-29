import { expect, test } from "@playwright/test";
import { ORIGINS, demoFences, inAttacker, presenterApi, resetA02Portal } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { Case } from "./victim-cases.ts";

/**
 * One table for every A02 lesson: each lesson task adds its rows (Vulnerable, Naive and Fixed), played in
 * the Victim frame with the landing page and the no-scrolling check at 1280×800 and 1920×950, as
 * a03-injection.spec.ts does for A03. Empty until the first lesson lands.
 */
// cleartext-login: Erik signs in over the hotel Wi-Fi (the lesson's victim-bot fence, 0 to 2 by mode).
// Vulnerable: the attacker signs in with the sniffed password in the Victim pane. Naive: the sniffed cookie
// is stashed (the lesson's fence) and the attacker's page opens Erik's Overview. Fixed: the run is the
// legitimate flow and the pane's own sign-in works.
const CLEARTEXT = "A02/cleartext-transport/hotel-wifi.md";
const [CT_USER, CT_SECRET] = await demoFences(CLEARTEXT, "victim");
const CT_TERMINAL = await demoFences(CLEARTEXT);
const ERIK_IN = { selector: "h1", text: /Welcome back, Erik/ };
const CT_SIGN_IN = { fill: { customer: CT_USER!, secret: CT_SECRET! }, submit: "button[type=submit]", shows: ERIK_IN };
const CASES: Case[] = [
  { variant: "cleartext-login", target: "portal", mode: "vulnerable", steps: [{ runVictim: 0 }, CT_SIGN_IN], landing: ERIK_IN },
  { variant: "cleartext-login", target: "portal", mode: "fixed", steps: [{ runVictim: 2 }, CT_SIGN_IN], landing: ERIK_IN },
];
test.beforeEach(resetA02Portal);

test("the A02 case table is well formed", () => {
  const seen = new Set<string>();
  for (const c of CASES) {
    const key = `${c.variant}/${c.mode}/${c.landing.selector}`;
    expect(seen.has(key), key).toBe(false);
    seen.add(key);
  }
});

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} ${c.mode} lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await play(page, c);
    });
  }
  test(`cleartext-login naive: the sniffed cookie opens Erik's Overview in the Victim pane at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const run = await presenterApi("/api/victim/run", { variant: "cleartext-login", mode: "naive", step: 2, index: 1 });
    expect(JSON.parse(run.text).ok, run.text).toBe(true);
    const stash = await inAttacker([CT_TERMINAL[2]!]);
    expect(stash.code, stash.stderr).toBe(0);
    await play(page, {
      variant: "cleartext-login",
      target: "portal",
      mode: "naive",
      steps: [{ openAttacker: 0, address: `${ORIGINS.portal}/v/cleartext-login/naive/overview`, shows: ERIK_IN }],
      landing: ERIK_IN,
    });
  });
}
