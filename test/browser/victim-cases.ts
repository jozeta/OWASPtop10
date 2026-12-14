import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS, collectorLog } from "../stack/helpers.ts";
import { followMode } from "../../presenter/shared/attacker-web.ts";

/**
 * A case plays its steps in the Victim frame (type into fields, press a button, open an address,
 * open a crafted link or a mailbox, or have the victim bot act), then checks the landing page, the attacker's
 * collector, and that no page along the way needs scrolling at the two stage sizes.
 */
export interface Case {
  variant: string;
  target: "shop" | "portal" | "intranet";
  mode: "vulnerable" | "naive" | "fixed";
  /** Each step runs in the Victim frame: fill fields (by name), click a submit control, or go to a path. */
  steps: Step[];
  landing: { selector: string; text: RegExp };
  /** Selectors that must not exist in the frame once the steps are done. */
  absent?: string[];
  /** What the attacker's collector must (`matches`, each within 5 s) or must not (`none`) have logged. */
  collector?: { matches?: RegExp[]; none?: RegExp };
  /** Rows a paged result may put on any page: each text must show up somewhere across the steps' `selector` text. */
  across?: { selector: string; texts: RegExp[] };
  /** Lines the presenter's trace strip must show once the steps are done (each within 10 s). */
  trace?: RegExp[];
  /** The Victim address bar on the entry page, when the entry redirects (a sign-in that hands out a sid). Default: the entry's URL. */
  entryAddress?: RegExp;
}

/**
 * A case with attacker-box commands around it: `attacker` runs before the steps and must print
 * `prints`, `afterwards` runs after them (the lesson's own fences, for the same mode). `name` tells
 * apart cases of the same variant and mode.
 */
export type TerminalCase = Case & { name?: string; attacker?: { run: string[]; prints: RegExp }; afterwards?: { run: string[]; prints: RegExp } };

/** `timeout` (ms) for a page that waits on something slow, such as a language model's answer (default: the config's). */
export type Shows = { selector: string; text: RegExp; timeout?: number };

/** The ways a step acts besides filling fields. */
interface Actions {
  /** Fields typed key by key (`pressSequentially`, then Tab), for pages that listen to keydown. */
  type?: Record<string, string>;
  /** Checkboxes to tick (by name), after the fields are filled. */
  check?: string[];
  /**
   * Click the n-th `[data-run-victim]` (0-based, in page order: the n-th victim-bot fence of the
   * lesson), then wait for the status line in that button's figure to read "Done".
   */
  runVictim?: number;
  /**
   * Click the n-th `[data-open-attacker]` (0-based, in page order: an `attacker-web` fence's button),
   * then wait for the Victim address bar to show `<collector>/<text>/<mode>`, or `address` when the
   * step sets it (an attacker page that redirects at once). Runs before `fill`, so a step can open the
   * attacker's page and fill its form.
   */
  openAttacker?: number;
  /**
   * The Victim address bar must show this URL once the step's page has loaded (a sign-in that
   * redirects to another origin, so the step lands somewhere its own action doesn't name).
   */
  address?: string | RegExp;
  /** A check of the step's own once its page shows (A05's build views look inside the attacker page's frame). */
  then?: (page: Page) => Promise<void>;
}

/**
 * A step that loads a page (`submit`, `goto` or `openLink`) must say what the page shows, so the fit
 * check never runs on the old page. `openLink` is the n-th (0-based, in page order) `[data-open-victim]`
 * on the presenter page (a crafted link in the lesson text); the Victim address bar must show that link's URL first.
 */
export type Step = {
  fill?: Record<string, string>;
  /**
   * The step's page is not HTML (a JSON or text answer): it reports no address and has no layout, so
   * the address bar and fit checks are skipped (a `goto` waits for the frame's own URL instead), and
   * `shows` reads `body` whatever its selector, or the document's root element when the selector is `:root`
   * (an XML or SVG document, which has no `body`).
   */
  plain?: true;
} & Actions &
  (
    | { submit?: undefined; goto?: undefined; openLink?: undefined; shows?: Shows }
    | { submit: string; goto?: string; openLink?: undefined; shows: Shows }
    | { submit?: string; goto: string; openLink?: undefined; shows: Shows }
    | { submit?: undefined; goto?: undefined; openLink: number; shows: Shows }
  );

/**
 * The two lesson layouts every fit row runs under: the ordinary page, and projector mode (from 900 px the
 * lesson's header moves into the top bar and the Victim/Attacker column is fixed under it, so the Victim pane
 * is a different size). A target page must fit the pane in both.
 */
export const LAYOUTS = [
  { name: "", projector: false },
  { name: " in projector mode", projector: true },
] as const;

/** Sets the presenter's projector switch before the page's first load, as a presenter's browser would have it. */
export async function useLayout(page: Page, projector: boolean): Promise<void> {
  await page.addInitScript((on) => localStorage.setItem("owasptop10.projector", on ? "1" : "0"), projector);
}

/** Plays one case in the Victim frame: its mode's entry page, then every step, checking each page fits. */
export async function play(page: Page, c: Case): Promise<void> {
  await page.goto(`/v/${c.variant}?step=2`);
  // The panel is sticky: scroll it fully into view, as the presenter does on the Demo step.
  await page.evaluate(() => window.scrollTo(0, document.querySelector(".victim-panel")!.getBoundingClientRect().top + window.scrollY - 16));
  const iframe = page.locator("iframe[data-victim]");
  const frame = page.frameLocator("iframe[data-victim]");
  const overflow = () => frame.locator("html").evaluate((el) => el.scrollHeight - el.clientHeight);
  const origin = ORIGINS[c.target];
  const modeBase = `${origin}/v/${c.variant}/${c.mode}/`;
  const logBefore = c.collector ? (await collectorLog()).length : 0;

  // The page opens on Vulnerable's entry; switch to this case's mode with the presenter's own switch,
  // so the frame and the panel's current mode (which a crafted link is built from) agree.
  const opened = (await iframe.getAttribute("src")) ?? "";
  const entry = opened.split("/vulnerable/")[1] ?? "";
  await page.locator(`[data-switch] a[data-mode="${c.mode}"]`).click();
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", c.mode);
  // Start every case from a fresh load of the entry page. On Naive and Fixed the switch itself loads
  // it (setting src again could race that load); on Vulnerable the frame is already there.
  // The address bar shows the same URL before and after that reload, so wait for the reload itself: an entry page that
  // takes a moment (A08's reads its cookie through the preferences service) would otherwise be replaced mid-check.
  if (c.mode === "vulnerable") {
    const reloaded = iframe.evaluate((f) => new Promise<void>((resolve) => f.addEventListener("load", () => resolve(), { once: true })));
    await iframe.evaluate((f, src) => ((f as HTMLIFrameElement).src = src), `${modeBase}${entry}`);
    await reloaded;
  }
  // The frame is on this mode's entry page: it must say so, and fit, before the first step.
  await expect(page.locator("[data-victim-address]")).toHaveText(c.entryAddress ?? `${modeBase}${entry}`);
  await expect(frame.locator("main")).toBeVisible();
  expect(await overflow(), "the entry page fits the pane").toBeLessThanOrEqual(0);
  let seen = "";
  for (const [i, step] of c.steps.entries()) {
    if (step.openAttacker !== undefined) {
      const button = page.locator("[data-open-attacker]").nth(step.openAttacker);
      const text = ((await button.locator("xpath=ancestor::figure[1]").locator("code").textContent()) ?? "").replace(/\n+$/, "");
      await button.click();
      // The attacker's page first (or, for one that redirects at once, where it sends the frame):
      // otherwise `shows` could be satisfied by the page it replaced.
      await expect(page.locator("[data-victim-address]")).toHaveText(step.address ?? `${ORIGINS.collector}/${text}/${c.mode}`);
    }
    if (step.goto !== undefined) {
      const href = new URL(step.goto, modeBase).href;
      await iframe.evaluate((f, src) => ((f as HTMLIFrameElement).src = src), href);
      if (step.plain) await expect.poll(async () => (await (await iframe.elementHandle())?.contentFrame())?.url()).toBe(href);
      // A goto the target redirects (A05's ?_switch_user) names where it lands in `address`.
      else await expect(page.locator("[data-victim-address]")).toHaveText(step.address ?? href);
    }
    for (const [name, value] of Object.entries(step.fill ?? {})) await frame.locator(`[name=${name}]`).fill(value);
    for (const [name, value] of Object.entries(step.type ?? {})) {
      const field = frame.locator(`[name=${name}]`);
      await field.pressSequentially(value);
      await field.press("Tab");
    }
    for (const name of step.check ?? []) await frame.locator(`[name=${name}]`).check();
    if (step.submit !== undefined) await frame.locator(step.submit).first().click();
    if (step.openLink !== undefined) {
      const button = page.locator("[data-open-victim]").nth(step.openLink);
      // The URL the link opens, parsed as the browser does, so the address bar can be checked against it.
      const linkText = ((await button.locator("xpath=ancestor::figure[1]").locator("code").textContent()) ?? "").replace(/\n+$/, "");
      // An attacker page it names follows the case's mode (CR6). A victim-mail figure opens its mailbox.
      const isMail = (await button.locator("xpath=ancestor::figure[1]").getAttribute("data-where")) === "victim-mail";
      const linkUrl = isMail ? `${ORIGINS.mail}/login?address=${encodeURIComponent(linkText)}` : new URL(followMode(linkText, new URL(ORIGINS.collector).host, c.mode), modeBase).href;
      await button.click();
      // The new address first: otherwise `shows` could be satisfied by the page the link replaced.
      await expect(page.locator("[data-victim-address]")).toHaveText(linkUrl);
    }
    if (step.runVictim !== undefined) {
      const button = page.locator("[data-run-victim]").nth(step.runVictim);
      // The status line of the button's own figure, as victim-run.ts finds it (not the n-th on the page).
      const status = button.locator("xpath=ancestor::figure[contains(concat(' ', @class, ' '), ' cmd ')][1]").locator("[data-run-status]");
      await button.click();
      await expect(status).toHaveText(/^Done/, { timeout: 60_000 });
    }
    if (step.address !== undefined) await expect(page.locator("[data-victim-address]")).toHaveText(step.address);
    // Every page a step reaches is checked, not only the last one.
    if (step.shows) await expect(frame.locator(step.plain ? (step.shows.selector === ":root" ? ":root" : "body") : step.shows.selector).first()).toContainText(step.shows.text, step.shows.timeout === undefined ? {} : { timeout: step.shows.timeout });
    if (step.then) await step.then(page);
    if (c.across) seen += (await frame.locator(c.across.selector).first().innerText()) + "\n";
    if (!step.plain) expect(await overflow(), `step ${i + 1} fits the pane`).toBeLessThanOrEqual(0);
  }
  for (const t of c.across?.texts ?? []) expect(seen, `${t} shows up across the pages`).toMatch(t);
  await expect(frame.locator(c.landing.selector).first()).toContainText(c.landing.text);
  for (const selector of c.absent ?? []) await expect(frame.locator(selector), `${selector} is absent`).toHaveCount(0);
  if (!c.steps.at(-1)?.plain) expect(await overflow(), "the landing page fits the pane").toBeLessThanOrEqual(0);
  for (const line of c.trace ?? []) {
    await expect(page.locator("ol[data-trace] .trace-detail").filter({ hasText: line }), `the trace strip shows ${line}`).not.toHaveCount(0, { timeout: 10_000 });
  }

  if (c.collector) {
    const newLines = async () => {
      const log = await collectorLog();
      return log.length >= logBefore ? log.slice(logBefore) : log;
    };
    for (const m of c.collector.matches ?? []) await expect.poll(newLines, { timeout: 5_000, message: `the collector logged ${m}` }).toMatch(m);
    if (c.collector.none) {
      await page.waitForTimeout(2_000);
      expect(await newLines(), "the collector logged nothing it should not").not.toMatch(c.collector.none);
    }
  }
}
