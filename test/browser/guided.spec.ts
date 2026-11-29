// The guided presentation (projector mode, the Demo step): Next and Back step through the lesson's own
// Demo fences, the step's real figure sits in the guide card, and a pointer "clicks" the real control.
// Lifecycle and failure cases here; the per-lesson walks follow at the end of the file.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS } from "../stack/helpers.ts";

const LESSON = "/v/path-traversal?step=2";

async function projector(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
}

async function openGuide(page: Page, path = LESSON): Promise<void> {
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
}

const next = (page: Page) => page.locator("button[data-guide-next]");
const stateOf = (page: Page) => page.locator("li[data-guide-step]:not([hidden]) [data-guide-state]");
/** Next, then wait until the step has finished (Done or a failure text). */
async function step(page: Page): Promise<void> {
  await next(page).click();
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("the button shows only in projector mode on the Demo step", async ({ page }) => {
  await page.goto(LESSON);
  await expect(page.locator("[data-guide-start]")).toBeHidden();
  await projector(page);
  await page.goto("/v/path-traversal?step=1");
  await expect(page.locator("[data-guide-start]")).toHaveCount(0);
  await page.goto(LESSON);
  await expect(page.getByRole("button", { name: "Guided presentation" })).toBeVisible();
});

test("open, Exit and Escape: the deck comes back with every figure in its place", async ({ page }) => {
  await projector(page);
  await page.goto(LESSON);
  const before = await page.locator("[data-deck] figure.cmd").evaluateAll((fs) => fs.map((f) => f.textContent));
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(next(page)).toBeFocused();
  await expect(page.locator("[data-guide-start]")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("[data-deck]")).toBeHidden();
  await step(page);
  await expect(page.locator("li[data-guide-step]:not([hidden]) figure.cmd")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("[data-deck]")).toBeVisible();
  expect(await page.locator("[data-deck] figure.cmd").evaluateAll((fs) => fs.map((f) => f.textContent))).toEqual(before);
  await expect(page.locator("[data-guide-home]")).toHaveCount(0);
  await expect(page.locator("[data-guide-pointer]")).toBeHidden();
  await expect(page.locator("[data-guide-start]")).toBeFocused();
  // Exit does the same; the deck's own buttons still work afterwards.
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await page.locator("button[data-guide-exit]").click();
  await expect(page.locator("[data-deck]")).toBeVisible();
  await page.locator("[data-deck] figure.cmd button[data-open-victim]").first().click();
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/);
});

test("P closes the guide", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await page.keyboard.press("p");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("[data-deck]")).toBeVisible();
  await expect(page.locator("[data-guide-home]")).toHaveCount(0);
});

test("a failed Send: the step says why, isn't done, and Next tries again", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  await step(page);
  await page.route("**/api/terminal/send", (r) => r.fulfill({ status: 502, body: "{}" }));
  await step(page);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 of 7");
  await expect(stateOf(page)).toHaveText(/^Not sent/);
  await page.unrouteAll();
  await step(page);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 of 7");
  await expect(stateOf(page)).toHaveText("Done");
});

test("Run while the victim bot is busy (409): the step says so and stays not done", async ({ page }) => {
  await projector(page);
  await page.route("**/api/victim/run", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "busy" }) }));
  await openGuide(page, "/v/csrf-get?step=2");
  // Step 6 is the first victim-bot: walk to it.
  for (let i = 0; i < 6; i++) await step(page);
  await expect(page.locator("li[data-guide-step]:not([hidden])")).toHaveAttribute("data-where", "victim-bot");
  await expect(stateOf(page)).not.toHaveText("Done");
  await expect(stateOf(page)).toHaveText(/busy|another/i);
});

const FILLS: [string, string, string][] = [
  ["/v/sqli-auth-bypass?step=2", "customer", "admin' -- -"],
  ["/v/idor-invoice-id?step=2", "customer", "anna.berg"],
  ["/v/session-fixation?step=2", "staff", "henrik.dahl"],
];

for (const [path, field, value] of FILLS) {
  test(`a victim step types into the real page: ${path}`, async ({ page }) => {
    test.setTimeout(240_000);
    // A session left signed in by an earlier test would skip the sign-in page.
    await resetTarget(new URL(path, "http://x").pathname.split("/")[2]!);
    await projector(page);
    await openGuide(page, path);
    // Walk to the first victim step.
    for (let i = 0; i < 10; i++) {
      await step(page);
      if ((await page.locator("li[data-guide-step]:not([hidden])").getAttribute("data-where")) === "victim") break;
    }
    await expect(stateOf(page)).toHaveText("Done");
    await expect(page.frameLocator("iframe[data-victim]").locator(`[name="${field}"]`)).toHaveValue(value);
  });
}

test("a fill the page refuses shows the presenter's sentence and the step stays not done", async ({ page }) => {
  await projector(page);
  await openGuide(page, "/v/idor-invoice-id?step=2");
  // The frame shows a page without the sign-in's fields.
  await page.locator("iframe[data-victim]").evaluate((f, src) => ((f as HTMLIFrameElement).src = src), `${ORIGINS.portal}/v/idor-invoice-id/vulnerable/reset`);
  await expect(page.locator("[data-victim-address]")).toHaveText(/\/reset$/);
  await step(page);
  await expect(stateOf(page)).toHaveText("Not typed: that page has no such field.");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true");
});

test("with reduced motion the pointer jumps and the action still happens", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await projector(page);
  await openGuide(page);
  await step(page);
  await expect(page.locator("[data-guide-pointer]")).toBeVisible();
  expect(await page.locator("[data-guide-pointer]").evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/);
});

test("the live region announces each step, and arrows step while the guide is open", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  const live = page.locator("[data-guide-live]");
  await step(page);
  await expect(live).toHaveText("Step 1 of 7. Vulnerable. First the page as staff use it. Open the travel policy:");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(page).toHaveURL(/step=2/);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 1 of 7");
  await expect(stateOf(page)).toHaveText("Done");
});

test("Back undoes nothing: Next onto a done step shows it without running it again", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  await step(page);
  const sends: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/terminal/send")) sends.push(r.method());
  });
  await step(page); // the curl
  await expect(stateOf(page)).toHaveText("Done");
  await page.locator("button[data-guide-back]").click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 of 7");
  await next(page).click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 of 7");
  await expect(stateOf(page)).toHaveText("Done");
  await page.waitForTimeout(500);
  expect(sends).toEqual(["POST"]);
});

test("a hand-picked mode is switched back before a step of another section", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page); // a Vulnerable link
  await page.locator('[data-switch] a[data-mode="fixed"]').click();
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", "fixed");
  await step(page); // the next Vulnerable link: the guide switches back first
  await expect(page.locator('[data-switch] a[data-mode="vulnerable"]')).toHaveAttribute("aria-current", "true");
  await expect(page.locator("[data-victim-address]")).toHaveText(/\/vulnerable\/hr\/policies\?doc=\.\.\/\.\.\/\.\.\/\.\.\/etc\/passwd$/);
});

/** Resets a lesson's target, waiting out a reset that is still running (409) and a slow restart. */
async function resetTarget(lesson: string): Promise<void> {
  const until = Date.now() + 170_000;
  for (;;) {
    let status = 0;
    try {
      const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGINS.presenter },
        body: JSON.stringify({ scope: { kind: "variant", id: lesson } }),
        signal: AbortSignal.timeout(150_000),
      });
      status = res.status;
    } catch {
      status = 0;
    }
    if (status === 200) return;
    expect(Date.now() < until && (status === 409 || status === 504 || status === 0), `reset ${lesson}: ${status}`).toBe(true);
    await new Promise((r) => setTimeout(r, 3000));
  }
}
