import { expect, test } from "@playwright/test";
import { clearIntranetTmp, demoFences, inAttacker, resetA07Portal } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { Shows, Step, TerminalCase } from "./victim-cases.ts";

// brute-force-hydra: hydra (or ffuf) first, then Linnea's sign-in in the Victim pane with the lesson's two fences.
const HYDRA = await demoFences("A07/brute-force/hydra.md");
const [HYDRA_STAFF, HYDRA_SECRET] = await demoFences("A07/brute-force/hydra.md", "victim");
const linneaSignsIn = (shows: Shows): Step[] => [{ fill: { staff: HYDRA_STAFF!, secret: HYDRA_SECRET! }, submit: "button[type=submit]", shows }];
const SIGNED_IN = { selector: ".who", text: /linnea\.forsberg/ };
const LOCKED = { selector: "p.alert", text: /locked for 15 minutes/ };
/** A wrong guess first, so the page with its message is checked to fit too. */
const WRONG: Step = { fill: { staff: HYDRA_STAFF!, secret: "not-her-password" }, submit: "button[type=submit]", shows: { selector: "p.alert", text: /Wrong staff ID or password/ } };

// credential-stuffing: the leaked list replayed from the attacker box, then Sofia's sign-in in the Victim pane.
const STUFFING = await demoFences("A07/credential-stuffing/leaked-list.md");
const [STUFFING_USER, STUFFING_SECRET] = await demoFences("A07/credential-stuffing/leaked-list.md", "victim");
const sofiaSignsIn = (shows: Shows): Step[] => [{ fill: { customer: STUFFING_USER!, secret: STUFFING_SECRET! }, submit: "button[type=submit]", shows }];
const SOFIA_IN = { selector: "h1", text: /Welcome back, sofia\.nyman/ };
/** Fixed answers a breached password exactly like a wrong one. */
const SOFIA_BREACHED = { selector: "p.alert", text: /Invalid username or password/ };

// password-spraying: the spray from the attacker box, then Mattias's sign-in in the Victim pane. In
// Fixed the attacker box is cut off (its own fence shows the refusal), but Mattias, from another
// source, still signs in.
const SPRAY = await demoFences("A07/password-spraying/one-password.md");
const [SPRAY_STAFF, SPRAY_SECRET] = await demoFences("A07/password-spraying/one-password.md", "victim");
const mattiasSignsIn = (shows: Shows): Step[] => [{ fill: { staff: SPRAY_STAFF!, secret: SPRAY_SECRET! }, submit: "button[type=submit]", shows }];
const MATTIAS_IN = { selector: ".who", text: /mattias\.holmgren/ };

/**
 * The A07 lessons, one row per case: the attacker box's commands (`attacker`), the steps in the
 * Victim frame, then the lesson's follow-up fences (`afterwards`). Each lesson adds its rows.
 */
const CASES: TerminalCase[] = [
  { variant: "brute-force-hydra", target: "intranet", mode: "vulnerable", attacker: { run: [HYDRA[0]!], prints: /password: Kanelbulle1/ }, steps: [WRONG, ...linneaSignsIn(SIGNED_IN)], landing: SIGNED_IN },
  { variant: "brute-force-hydra", target: "intranet", mode: "naive", attacker: { run: [HYDRA[2]!], prints: /Kanelbulle1/ }, steps: linneaSignsIn(SIGNED_IN), landing: SIGNED_IN },
  { variant: "brute-force-hydra", target: "intranet", mode: "fixed", attacker: { run: [HYDRA[3]!], prints: /0 valid password/ }, steps: linneaSignsIn(LOCKED), landing: LOCKED, absent: ["form.signin-form"] },
  { variant: "password-spraying", target: "intranet", mode: "vulnerable", attacker: { run: [SPRAY[1]!], prints: /login: mattias\.holmgren\s+password: Vinter2021!/ }, steps: mattiasSignsIn(MATTIAS_IN), landing: MATTIAS_IN },
  { variant: "password-spraying", target: "intranet", mode: "naive", attacker: { run: [SPRAY[3]!], prints: /login: mattias\.holmgren/ }, steps: mattiasSignsIn(MATTIAS_IN), landing: MATTIAS_IN },
  { variant: "password-spraying", target: "intranet", mode: "fixed", attacker: { run: [SPRAY[5]!], prints: /0 valid password/ }, steps: mattiasSignsIn(MATTIAS_IN), landing: MATTIAS_IN, afterwards: { run: [SPRAY[6]!], prints: /Too many failed sign-ins from your address/ } },
  { variant: "credential-stuffing", target: "portal", mode: "vulnerable", attacker: { run: [STUFFING[1]!], prints: /login: sofia\.nyman\s+password: cloudberry-jam-3/ }, steps: sofiaSignsIn(SOFIA_IN), landing: SOFIA_IN },
  { variant: "credential-stuffing", target: "portal", mode: "naive", attacker: { run: [STUFFING[4]!], prints: /303 sofia\.nyman/ }, steps: sofiaSignsIn(SOFIA_IN), landing: SOFIA_IN },
  { variant: "credential-stuffing", target: "portal", mode: "fixed", attacker: { run: [STUFFING[5]!], prints: /0 valid password/ }, steps: sofiaSignsIn(SOFIA_BREACHED), landing: SOFIA_BREACHED },
];

// The lessons change portal rows, add codes and tokens, and fill the intranet's failure counters:
// never rely on test order.
test.beforeEach(async () => {
  await resetA07Portal();
  await clearIntranetTmp();
});

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      if (c.attacker) {
        const r = await inAttacker(c.attacker.run);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.attacker.prints);
      }
      await play(page, c);
      if (c.afterwards) {
        const r = await inAttacker(c.afterwards.run);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.afterwards.prints);
      }
    });
  }
}

test("the A07 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
