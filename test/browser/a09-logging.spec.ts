import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS, inAttacker, parseOpsPage, resetA09Intranet, resetA09Portal, resetA09Shop } from "../stack/helpers.ts";
import { BRUTE_FORCE_NO_ALERT, LOG_INJECTION, LOGS_DELETED_AFTER_RCE } from "../stack/a09-payloads.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Step, TerminalCase } from "./victim-cases.ts";

// The A09 case table: one row per lesson mode, added by each lesson task (Tasks 3–7). A row may run the lesson's
// terminal fences first (the replayed attack), plays its victim, victim-link and victim-bot steps in the Victim frame,
// checks the landing on Nordvik Ops · Logs (a line, an alert or the empty state), and that no page needs scrolling at
// 1280×800 and 1920×950. `before` empties the lesson's logs first (resetA09Shop, resetA09Portal or resetA09Intranet).
/** attack-leaves-no-trace's replayed UNION, as the lesson's fence sends it (`commented`: the UNION/**\/SELECT spelling). */
const union = (mode: string, commented = false) =>
  `curl -sG http://10.68.0.11:3000/v/attack-leaves-no-trace/${mode}/search --data-urlencode "q=x' UNION${commented ? "/**/" : " "}SELECT username, 0, password_hash FROM users -- -" | grep -oE '[0-9a-f]{32}' | head -3`;
const ADMIN_HASH = /^fa19d0b2cf866d5eb316667e61745a6e$/m;
const OPS_LOGS = { selector: "body", text: /Nordvik Ops · Logs/ };
/**
 * logs-deleted-after-rce: a `; rm -f` check's page, whose output ends in ping's summary (rm prints nothing). The `; id`
 * page before it ends in id's line, so this never matches the old page and the next click never cuts the rm short.
 */
const RM_DONE = { selector: ".output", text: /rtt min\/avg\/max\/mdev = [\d./]+ ms$/ };

/**
 * Opens the n-th `ops/logs` link and checks that `text` (a highlight's payoff) is drawn inside the Log panel's visible
 * box and the frame's viewport: the panel scrolls inside itself and opens at its end (T3-A1, P-F13).
 */
const opsLogsShowing = (openLink: number, text: string): Step => ({
  openLink,
  shows: OPS_LOGS,
  then: async (page) => {
    const pre = page.frameLocator("iframe[data-victim]").locator("pre.ops-lines");
    await expect(pre).toContainText(text);
    const inside = await pre.evaluate((el, t) => {
      const node = el.firstChild;
      const at = node?.textContent?.indexOf(t) ?? -1;
      if (!node || at < 0) return "missing";
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + t.length);
      const r = range.getBoundingClientRect();
      // The Log panel's visible box is its scroller's (the pre inside it is as tall as all its lines).
      const box = (el.closest(".ops-scroll") ?? el).getBoundingClientRect();
      return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.bottom <= window.innerHeight + 1 ? "inside" : `outside: ${r.top}-${r.bottom} vs ${box.top}-${box.bottom}`;
    }, text);
    expect(inside).toBe("inside");
  },
});

/** The Victim frame's page as the browser parsed it (a lone CR is already a line break there), read by parseOpsPage. */
async function framedOpsLines(page: Page): Promise<string[]> {
  const frame = await (await page.locator("iframe[data-victim]").elementHandle())!.contentFrame();
  return parseOpsPage(await frame!.content()).lines;
}

/**
 * log-injection: opens the n-th `ops/logs` link; the forged sign-in must be a record of its own (T1-H2: on Naive the
 * standalone one, not the glued `\n` attempt, which holds the same text), and that occurrence (the `last` one on Naive)
 * must be drawn inside the Log panel and the frame's viewport. A long record wraps (P-F13), so "a record of its own" is
 * checked on the parsed records, never by where the text sits on the screen (Task 2 review, minor 2).
 */
const forgedLineShowing = (openLink: number, occurrence: "first" | "last"): Step => ({
  openLink,
  shows: OPS_LOGS,
  then: async (page) => {
    const lines = await framedOpsLines(page);
    expect(lines.filter((l) => LOG_INJECTION.forgedLine.test(l)), lines.join("\n")).toHaveLength(1);
    const pre = page.frameLocator("iframe[data-victim]").locator("pre.ops-lines");
    const inside = await pre.evaluate((el, [t, last]) => {
      const node = el.firstChild;
      const text = node?.textContent ?? "";
      const at = last ? text.lastIndexOf(t) : text.indexOf(t);
      if (!node || at < 0) return "missing";
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + t.length);
      const r = range.getBoundingClientRect();
      // The Log panel's visible box is its scroller's (the pre inside it is as tall as all its lines).
      const box = (el.closest(".ops-scroll") ?? el).getBoundingClientRect();
      return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.bottom <= window.innerHeight + 1 ? "inside" : `outside: ${r.top}-${r.bottom} vs ${box.top}-${box.bottom}`;
    }, [LOG_INJECTION.forged, occurrence === "last"] as const);
    expect(inside).toBe("inside");
  },
});

/** log-injection's Fixed: each record parses as one JSON object with its line break inside `staff`; none starts with the forged text. */
const fixedRecordsShowing = (openLink: number): Step => ({
  openLink,
  shows: OPS_LOGS,
  then: async (page) => {
    const lines = await framedOpsLines(page);
    expect(lines).toHaveLength(2);
    const staff = lines.map((l) => (JSON.parse(l) as { staff: string }).staff);
    expect(staff[0]).toContain("\n");
    expect(staff[1]).toContain("\r");
    for (const l of lines) expect(l.startsWith('{"time":')).toBe(true);
  },
});

/** brute-force-no-alert's Alerts panel: the empty state, drawn inside the frame's viewport (the stage's highlight). */
const noAlertsShowing = (openLink: number): Step => ({
  openLink,
  shows: OPS_LOGS,
  then: async (page) => {
    const empty = page.frameLocator("iframe[data-victim]").locator("p.ops-empty");
    await expect(empty).toHaveText("No alerts.");
    const inside = await empty.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= window.innerHeight + 1 ? "inside" : `outside: ${r.top}-${r.bottom} vs ${window.innerHeight}`;
    });
    expect(inside).toBe("inside");
  },
});

/** `attackerMs`: a case may give its attacker commands more time (hydra: 60 s). */
const CASES: Array<TerminalCase & { before?: () => Promise<void>; attackerMs?: number }> = [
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
  {
    variant: "secrets-in-logs",
    target: "portal",
    mode: "vulnerable",
    before: resetA09Portal,
    steps: [{ runVictim: 0 }, opsLogsShowing(0, "secret=lingonberry-2021")],
    landing: { selector: "pre.ops-lines", text: /POST \/login 303 next=invoices&customer=erik\.lund&secret=lingonberry-2021/ },
    absent: ["li.ops-alert"],
    afterwards: { run: ["/opt/tools/portal-login.py secrets-in-logs/vulnerable erik.lund lingonberry-2021"], prints: /^erik\.lund: 303 -> \/v\/secrets-in-logs\/vulnerable\/invoices/m }, // secret-scan:allow
  },
  {
    variant: "secrets-in-logs",
    target: "portal",
    mode: "naive",
    before: resetA09Portal,
    steps: [{ runVictim: 1 }, { runVictim: 2 }, opsLogsShowing(2, "GET /reset/choose?token=")],
    landing: { selector: "pre.ops-lines", text: /secret=\*\*\*[\s\S]*GET \/reset\/choose\?token=[0-9a-f]{64} 200$/ },
    absent: ["li.ops-alert"],
  },
  {
    variant: "secrets-in-logs",
    target: "portal",
    mode: "fixed",
    before: resetA09Portal,
    steps: [{ runVictim: 3 }, { runVictim: 4 }, opsLogsShowing(3, "GET /reset/choose 200 customer=-")],
    landing: { selector: "pre.ops-lines", text: /^(?![\s\S]*(?:lingonberry|token=|secret=))[\s\S]*POST \/login 303 customer=erik\.lund[\s\S]*GET \/reset\/choose 200 customer=-$/ },
    absent: ["li.ops-alert"],
  },
  {
    variant: "log-injection",
    target: "intranet",
    mode: "vulnerable",
    before: resetA09Intranet,
    attacker: { run: [LOG_INJECTION.fence("vulnerable")], prints: /^200$/m },
    steps: [forgedLineShowing(0, "first")],
    landing: { selector: "pre.ops-lines", text: /WARN sso: sign-in failed for henrik\.dahl from 10\.20\.4\.17\n\S+Z INFO sso: signed in: henrik\.dahl from 10\.20\.4\.17\n\S+Z WARN sso: sign-in failed for nobody from 10\.68\.0\.20$/ },
    absent: ["li.ops-alert"],
  },
  {
    variant: "log-injection",
    target: "intranet",
    mode: "naive",
    name: "the \\r attempt after the glued \\n one",
    before: resetA09Intranet,
    attacker: { run: [LOG_INJECTION.fence("naive"), LOG_INJECTION.fence("naive", "r")], prints: /^200\n200$/m },
    steps: [forgedLineShowing(2, "last")],
    landing: { selector: "pre.ops-lines", text: /10\.20\.4\.17\d{4}-[\s\S]*\n\S+Z INFO sso: signed in: henrik\.dahl from 10\.20\.4\.17\n\S+Z WARN sso: sign-in failed for nobody from 10\.68\.0\.20$/ },
    absent: ["li.ops-alert"],
  },
  {
    variant: "log-injection",
    target: "intranet",
    mode: "fixed",
    before: resetA09Intranet,
    attacker: { run: [LOG_INJECTION.fence("fixed"), LOG_INJECTION.fence("fixed", "r")], prints: /^200\n200$/m },
    steps: [fixedRecordsShowing(3)],
    landing: { selector: "pre.ops-lines", text: /"event":"sso\.failed","ip":"10\.68\.0\.20","staff":"henrik\.dahl from 10\.20\.4\.17\\r/ },
    absent: ["li.ops-alert"],
  },
  {
    variant: "brute-force-no-alert",
    target: "intranet",
    mode: "vulnerable",
    before: resetA09Intranet,
    attackerMs: 60_000,
    attacker: { run: [BRUTE_FORCE_NO_ALERT.hydra("vulnerable")], prints: /1 valid password found/ },
    steps: [noAlertsShowing(0)],
    landing: { selector: "pre.ops-lines", text: /WARN intranet: sso: sign-in failed for linnea\.forsberg from 10\.68\.0\.20[\s\S]*INFO intranet: sso: signed in: linnea\.forsberg from 10\.68\.0\.20/ },
    absent: ["li.ops-alert"],
  },
  {
    variant: "brute-force-no-alert",
    target: "intranet",
    mode: "naive",
    name: "the spray after a reset",
    before: resetA09Intranet,
    attackerMs: 60_000,
    attacker: { run: [BRUTE_FORCE_NO_ALERT.spray("naive")], prints: BRUTE_FORCE_NO_ALERT.found.spray },
    steps: [noAlertsShowing(2)],
    landing: { selector: "pre.ops-lines", text: /INFO intranet: sso: signed in: mattias\.holmgren from 10\.68\.0\.20/ },
    absent: ["li.ops-alert"],
  },
  {
    variant: "brute-force-no-alert",
    target: "intranet",
    mode: "fixed",
    before: resetA09Intranet,
    attackerMs: 60_000,
    attacker: { run: [BRUTE_FORCE_NO_ALERT.hydra("fixed")], prints: /1 valid password found/ },
    steps: [{ openLink: 3, shows: OPS_LOGS }],
    landing: { selector: "ul.ops-alerts", text: /Brute force against linnea\.forsberg[\s\S]*Unusual sign-in failures/ },
    absent: ["li.ops-alert + li.ops-alert + li.ops-alert"],
  },
  // logs-deleted-after-rce: the stage's attack (Network check, the viewer, back, rm -f, the viewer), then Fixed's alert.
  {
    variant: "logs-deleted-after-rce",
    target: "intranet",
    mode: "vulnerable",
    before: resetA09Intranet,
    steps: [
      { fill: { host: LOGS_DELETED_AFTER_RCE.id }, submit: "button[type=submit]", shows: { selector: ".output", text: /uid=33\(www-data\)/ } },
      opsLogsShowing(0, "host=10.68.0.11; id"),
      { openLink: 1, shows: { selector: "h1", text: /^Network check$/ } },
      { fill: { host: LOGS_DELETED_AFTER_RCE.rmLog("vulnerable") }, submit: "button[type=submit]", shows: RM_DONE },
      { openLink: 2, shows: OPS_LOGS },
    ],
    landing: { selector: "pre.ops-lines.ops-empty", text: /^No log entries\.$/ },
    absent: ["li.ops-alert", "p.ops-notice"],
  },
  {
    variant: "logs-deleted-after-rce",
    target: "intranet",
    mode: "fixed",
    before: resetA09Intranet,
    steps: [
      { fill: { host: LOGS_DELETED_AFTER_RCE.id }, submit: "button[type=submit]", shows: { selector: ".output", text: /uid=33\(www-data\)/ } },
      { fill: { host: LOGS_DELETED_AFTER_RCE.rmBoth("fixed") }, submit: "button[type=submit]", shows: RM_DONE },
      opsLogsShowing(6, "rm -f /tmp/ops/log/logs-deleted-after-rce-fixed.log"),
    ],
    landing: { selector: "li.ops-alert", text: /The local log lost lines\s+intranet: 0 lines on the server, 2 shipped/ },
    absent: ["li.ops-alert + li.ops-alert", "p.ops-notice"],
  },
];

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      if (c.before) await c.before();
      if (c.attacker) {
        const r = await inAttacker(c.attacker.run, c.attackerMs ?? 10_000);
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

// Task 8's row: after a09-fixed-matrix.test.ts has filled them, every Fixed viewer fits 1280×800 (the page itself never
// scrolls; the Log panel scrolls inside itself).
test("every Fixed Nordvik Ops · Logs viewer fits 1280×800 without the page scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [origin, id] of [[ORIGINS.shop, "attack-leaves-no-trace"], [ORIGINS.portal, "secrets-in-logs"], [ORIGINS.intranet, "log-injection"], [ORIGINS.intranet, "brute-force-no-alert"], [ORIGINS.intranet, "logs-deleted-after-rce"]] as const) {
    await page.goto(`${origin}/v/${id}/fixed/ops/logs`);
    await expect(page.locator("pre.ops-lines")).toBeVisible();
    const over = await page.evaluate(() => ({ x: document.documentElement.scrollWidth - document.documentElement.clientWidth, y: document.documentElement.scrollHeight - window.innerHeight }));
    expect(over.x, `${id}: sideways`).toBeLessThanOrEqual(0);
    expect(over.y, `${id}: down`).toBeLessThanOrEqual(1);
  }
});

// The stage's highlight (frame.js's nordvik:highlight) splits the log's one text node into the text before, one <mark>
// and the text after. The lines must keep their order on screen: a highlighted line between two others stays between
// them (the Log panel opens at its end without reordering what it shows).
test("a highlight in the Log panel keeps the lines in their order", async ({ page }) => {
  await resetA09Shop();
  for (const q of ["first-line", "middle-line", "last-line"]) {
    const res = await fetch(`${ORIGINS.shop}/v/attack-leaves-no-trace/fixed/search?q=${q}`);
    expect(res.status).toBe(200);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${ORIGINS.shop}/v/attack-leaves-no-trace/fixed/ops/logs`);
  const order = await page.locator("pre.ops-lines").evaluate((pre) => {
    const node = pre.firstChild as Text;
    const text = 'q="middle-line"';
    const at = node.data.indexOf(text);
    // As frame.js marks it: the text before, a <mark> with the text, the text after.
    const mark = document.createElement("mark");
    mark.textContent = text;
    pre.insertBefore(document.createTextNode(node.data.slice(0, at)), node);
    pre.insertBefore(mark, node);
    pre.insertBefore(document.createTextNode(node.data.slice(at + text.length)), node);
    pre.removeChild(node);
    const top = (t: string): number => {
      for (const n of pre.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE) continue;
        const i = (n as Text).data.indexOf(t);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + t.length);
        return range.getBoundingClientRect().top;
      }
      return Number.NaN;
    };
    return { first: top('q="first-line"'), middle: mark.getBoundingClientRect().top, last: top('q="last-line"') };
  });
  expect(order.first, JSON.stringify(order)).toBeLessThan(order.middle);
  expect(order.middle, JSON.stringify(order)).toBeLessThan(order.last);
  await resetA09Shop();
});

test("the A09 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
