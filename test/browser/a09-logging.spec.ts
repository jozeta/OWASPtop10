import { expect, test } from "@playwright/test";
import { inAttacker, resetA09Shop } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

// The A09 case table: one row per lesson mode, added by each lesson task (Tasks 3–7). A row may run the lesson's
// terminal fences first (the replayed attack), plays its victim, victim-link and victim-bot steps in the Victim frame,
// checks the landing on Nordvik Ops · Logs (a line, an alert or the empty state), and that no page needs scrolling at
// 1280×800 and 1920×950. `before` empties the lesson's logs first (resetA09Shop, resetA09Portal or resetA09Intranet).
/** attack-leaves-no-trace's replayed UNION, as the lesson's fence sends it (`commented`: the UNION/**\/SELECT spelling). */
const union = (mode: string, commented = false) =>
  `curl -sG http://10.68.0.11:3000/v/attack-leaves-no-trace/${mode}/search --data-urlencode "q=x' UNION${commented ? "/**/" : " "}SELECT username, 0, password_hash FROM users -- -" | grep -oE '[0-9a-f]{32}' | head -3`;
const ADMIN_HASH = /^fa19d0b2cf866d5eb316667e61745a6e$/m;
const OPS_LOGS = { selector: "body", text: /Nordvik Ops · Logs/ };

const CASES: Array<TerminalCase & { before?: () => Promise<void> }> = [
  {
    variant: "attack-leaves-no-trace",
    target: "shop",
    mode: "vulnerable",
    before: resetA09Shop,
    attacker: { run: [union("vulnerable")], prints: ADMIN_HASH },
    steps: [{ openLink: 0, shows: OPS_LOGS }],
    landing: { selector: "pre.ops-lines.ops-empty", text: /^No log entries\.$/ },
    absent: ["li.ops-alert"],
  },
  {
    variant: "attack-leaves-no-trace",
    target: "shop",
    mode: "naive",
    name: "UNION/**/SELECT after the plain UNION",
    before: resetA09Shop,
    attacker: { run: [union("naive"), union("naive", true)], prints: ADMIN_HASH },
    steps: [{ openLink: 1, shows: OPS_LOGS }],
    landing: { selector: "li.ops-alert", text: /Possible SQL injection in search/ },
    absent: ["li.ops-alert + li.ops-alert", "pre.ops-lines:not(.ops-empty)"],
  },
  {
    variant: "attack-leaves-no-trace",
    target: "shop",
    mode: "fixed",
    before: resetA09Shop,
    attacker: { run: [union("fixed"), union("fixed", true)], prints: ADMIN_HASH },
    steps: [{ openLink: 3, shows: OPS_LOGS }],
    landing: { selector: "pre.ops-lines", text: /INFO shop: search: from=10\.68\.0\.20 rows=8 q="x' UNION\/\*\*\/SELECT username, 0, password_hash FROM users -- -"/ },
    absent: ["li.ops-alert + li.ops-alert + li.ops-alert"],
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

test("the A09 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
