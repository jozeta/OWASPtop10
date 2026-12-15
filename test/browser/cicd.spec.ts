import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { ORIGINS, compose, inAttacker, requireServices, resetForge, waitHealthy } from "../stack/helpers.ts";
import { parseVariant } from "../../presenter/src/content/parse.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Case, Step } from "./victim-cases.ts";

// The OWASP Top 10 CI/CD Security Risks lab's four lessons in the Victim pane. Every step but the intranet's IT pages
// is a terminal step, so each case first runs its mode's own terminal fences (read from the lesson, in Demo order, in
// one shell: a refused push is part of the attack), then opens the mode's Victim links and checks each page shows the
// mode's outcome and fits the pane at the two stage sizes. The forge's state per lesson and mode is its own repository,
// so a mode is attacked once per worker and its pages are read in every layout; the step-by-step outcomes (the plain
// attack failing before the bypass lands) are the stack tests' (test/stack/cicd-*.test.ts).

type Mode = Case["mode"];
const LESSONS = {
  "poisoned-pipeline": "CICD-SEC-4/poisoned-pipeline/pull-request-build.md",
  "release-tag-bypass": "CICD-SEC-1/flow-control/release-tag.md",
  "stale-contractor-token": "CICD-SEC-2/identity/stale-token.md",
  "history-rewrite-unlogged": "CICD-SEC-10/logging/history-rewrite.md",
} as const;
type Lesson = keyof typeof LESSONS;

/** The lesson's terminal fences of `mode`'s Demo part, in order (the stage's guide knows each fence's part). */
function terminalFences(lesson: Lesson, mode: Mode): string[] {
  const file = new URL(`../../content/${LESSONS[lesson]}`, import.meta.url);
  const variant = parseVariant(readFileSync(file, "utf8"), file.pathname, { collector: new URL(ORIGINS.collector).host });
  return variant.guide.filter((s) => s.mode === mode && s.where === "attacker-terminal").map((s) => s.text);
}

const SEED_BANNER = /^All systems operational\.$/;
const BANNER: Record<Lesson, RegExp> = {
  "poisoned-pipeline": /^All customer accounts are locked\. Unlock yours at nordvik-unlock\.example$/,
  "release-tag-bypass": /^All sign-ins have moved\. Sign in again at nordvik-account\.example$/,
  "stale-contractor-token": /^Nordvik accounts are moving\. Confirm yours at nordvik-verify\.example$/,
  "history-rewrite-unlogged": /^All systems operational\.$/,
};
const SUPPORT_LINE = /Call Nordvik support on \+46 70-174 06 82/;

const LOG = "pre.whole-log";
/** Opens the lesson's n-th Victim link (0-based, in the Demo's page order) and checks what it shows. */
const link = (n: number, selector: string, text: RegExp): Step => ({ openLink: n, shows: { selector, text } });
/** Loads a page of the mode that no link of its part opens (the Fixed parts' unchanged Service status). */
const visit = (path: string, selector: string, text: RegExp): Step => ({ goto: path, shows: { selector, text } });
const banner = (lesson: Lesson) => ({ selector: ".release p.banner", text: BANNER[lesson] });

type CicdCase = Case & { variant: Lesson; target: "intranet" };

const CASES: CicdCase[] = [
  // CICD-SEC-4 poisoned-pipeline. Links: [0] V pipelines/latest, [1] V status, [2] N pipelines/latest, [3] N status,
  // [4] F pipelines/latest.
  {
    variant: "poisoned-pipeline",
    target: "intranet",
    mode: "vulnerable",
    steps: [link(0, LOG, /from the pushed commit[\s\S]*Secrets: DEPLOY_TOKEN[\s\S]*deploy-token: \S{20,}/), link(1, ".release-head", /Production runs status-fix .* by deploy API/)],
    landing: banner("poisoned-pipeline"),
  },
  {
    variant: "poisoned-pipeline",
    target: "intranet",
    mode: "naive",
    steps: [link(2, LOG, /from main[\s\S]*Secrets: DEPLOY_TOKEN[\s\S]*deploy-token: \S{20,}/), link(3, ".release-head", /Production runs status-fix .* by deploy API/)],
    landing: banner("poisoned-pipeline"),
  },
  {
    variant: "poisoned-pipeline",
    target: "intranet",
    mode: "fixed",
    steps: [link(4, LOG, /Secrets: none[\s\S]*deploy-token: Cg==/), visit("it/status", ".release-head", /Production runs main /)],
    landing: { selector: ".release p.banner", text: SEED_BANNER },
  },

  // CICD-SEC-1 release-tag-bypass. Links: [0] V status, [1] N pipelines/latest, [2] N status, [3] F status.
  {
    variant: "release-tag-bypass",
    target: "intranet",
    mode: "vulnerable",
    steps: [link(0, ".release-head", /Production runs main .* by henrik\.dahl/)],
    landing: banner("release-tag-bypass"),
  },
  {
    variant: "release-tag-bypass",
    target: "intranet",
    mode: "naive",
    steps: [link(1, LOG, /for refs\/tags\/release-2026\.12\.1 [\s\S]*Deployed [0-9a-f]{7} to production\./), link(2, ".release-head", /Production runs release-2026\.12\.1 /)],
    landing: banner("release-tag-bypass"),
  },
  {
    variant: "release-tag-bypass",
    target: "intranet",
    mode: "fixed",
    steps: [link(3, ".release-head", /Production runs main .* by Henrik Dahl/), visit("it/pipelines", "main", /No pipelines yet\./)],
    landing: { selector: "main", text: /No pipelines yet\./ },
  },

  // CICD-SEC-2 stale-contractor-token. Links: [0] V status, [1] N pipelines/latest, [2] N status, [3] F status.
  {
    variant: "stale-contractor-token",
    target: "intranet",
    mode: "vulnerable",
    steps: [link(0, ".release-head", /Production runs main .* by ext\.jonas/)],
    landing: banner("stale-contractor-token"),
  },
  {
    variant: "stale-contractor-token",
    target: "intranet",
    mode: "naive",
    steps: [link(1, LOG, /a push by ext\.jonas[\s\S]*Deployed [0-9a-f]{7} to production\./), link(2, ".release-head", /Production runs main .* by ext\.jonas/)],
    landing: banner("stale-contractor-token"),
  },
  {
    variant: "stale-contractor-token",
    target: "intranet",
    mode: "fixed",
    steps: [link(3, ".release-head", /Production runs main .* by Henrik Dahl/)],
    landing: { selector: ".release p.banner", text: SEED_BANNER },
  },

  // CICD-SEC-10 history-rewrite-unlogged. Links: [0] V status, [1] V ops/logs, [2] N ops/logs, [3] N status, [4] F ops/logs.
  {
    variant: "history-rewrite-unlogged",
    target: "intranet",
    mode: "vulnerable",
    steps: [link(0, ".release", SUPPORT_LINE), link(1, "main", /No alerts\.[\s\S]*No log entries\./)],
    landing: { selector: "main", text: /No alerts\./ },
  },
  {
    variant: "history-rewrite-unlogged",
    target: "intranet",
    mode: "naive",
    steps: [link(2, "main", /No alerts\.[\s\S]*No log entries\./), link(3, ".release", SUPPORT_LINE)],
    landing: { selector: ".release-head", text: /by oskar\.viklund/ },
  },
  {
    variant: "history-rewrite-unlogged",
    target: "intranet",
    mode: "fixed",
    steps: [link(4, ".ops-alerts", /History of main was rewritten/), visit("it/status", ".release", SUPPORT_LINE)],
    landing: { selector: ".release-head", text: /by oskar\.viklund/ },
  },
];

/**
 * The lesson modes this worker has attacked since its last forge reset. The forge is one for the whole stack, so this
 * is only right with one worker (playwright.config.ts's `workers: 1`): with two, one worker's resetForge would wipe an
 * attack the other still reads. attack() asserts it.
 */
const attacked = new Set<string>();

/** Runs the mode's terminal fences once per worker (a new worker starts from a reset forge). */
async function attack(c: CicdCase): Promise<void> {
  expect(test.info().config.workers, "cicd.spec shares the one forge between its cases: it needs workers: 1").toBe(1);
  const key = `${c.variant}/${c.mode}`;
  if (attacked.has(key)) return;
  if (attacked.size === 0) await resetForge();
  const r = await inAttacker(["cd ~", ...terminalFences(c.variant, c.mode)], 240_000);
  // The run's own exit is its last fence's, and a refused clone or push is part of a Naive or Fixed attack, so only a
  // broken run (no git server, a missing tool) fails here; the pages below check the outcome.
  expect(r.stdout + r.stderr).not.toMatch(/Could not resolve host|Failed to connect|command not found/);
  attacked.add(key);
}

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      test.setTimeout(300_000);
      await requireServices(["forge", "builder"]);
      await attack(c);
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, c);
    });
  }
}

test("with the git server stopped, every CI/CD lesson's Victim pane says how to start it, and the IT pages say it is down", async ({ page }) => {
  test.setTimeout(240_000);
  await requireServices(["forge", "builder"]);
  const stop = await compose("stop", "forge");
  expect(stop.code, stop.stderr).toBe(0);
  try {
    for (const id of Object.keys(LESSONS)) {
      await page.goto(`/v/${id}?step=2`);
      await expect(page.getByText("The git server isn't running.")).toBeVisible();
      await expect(page.locator('figure.cmd[aria-label="Command to start the git server"] code')).toHaveText("docker compose --profile cicd up -d forge");
      const code = await fetch(`${ORIGINS.intranet}/v/${id}/vulnerable/it/code`, { signal: AbortSignal.timeout(10_000) });
      expect(code.status).toBe(503);
      expect(await code.text()).toContain("The git server is not running.");
    }
  } finally {
    expect((await compose("start", "forge")).code).toBe(0);
    await waitHealthy("forge", 120_000);
    // A restarted forge is back at the seed: every mode has to be attacked again.
    attacked.clear();
  }
});

test("the CI/CD case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
  expect(new Set(CASES.map((c) => c.variant)).size).toBe(4);
  for (const c of CASES) {
    expect(terminalFences(c.variant, c.mode).length, `${c.variant}/${c.mode} has terminal fences`).toBeGreaterThan(0);
    for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined || s.openLink !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
  }
});
