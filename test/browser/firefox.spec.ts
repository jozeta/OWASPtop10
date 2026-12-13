// CR1: Firefox follows the Fetch spec and sends `Origin: null` on a same-origin POST when the
// page's Referrer-Policy is no-referrer, so requirePresenterOrigin refused Reset and Send there.
// This file runs in the `firefox` project only (playwright.config.ts).
import { expect, test } from "@playwright/test";
import { compose } from "../stack/helpers.ts";
import { openMailboxInVictim } from "./mailbox.ts";

const PAGE = "/v/sqli-auth-bypass?step=2";

test("Send reaches the attacker terminal from Firefox", async ({ page }) => {
  await page.goto(PAGE);
  const send = page.locator("article[data-deck] figure.cmd button[data-send]").first();
  const answer = page.waitForResponse((r) => r.url().endsWith("/api/terminal/send"));
  await send.click();
  expect((await answer).status()).toBe(204);
  await expect(send).toHaveText(/^Sent/);
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "C-u");
});

test("the shop's password field shows dots in Firefox too, though it is not type=password", async ({ page }) => {
  await page.goto(PAGE);
  const field = page.frameLocator("iframe[data-victim]").locator("input[name=secret]");
  await expect(field).toHaveAttribute("type", "text");
  expect(await field.evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Nordvik Dots");
    expect(await field.evaluate((el) => getComputedStyle(el).getPropertyValue("-webkit-text-security"))).toBe("none");
});

test("Reset works from Firefox", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(PAGE);
  await page.locator("button[data-reset]").click();
  const answer = page.waitForResponse((r) => r.url().endsWith("/api/reset"), { timeout: 60_000 });
  await page.locator("[data-reset-confirm] [data-reset-yes]").click();
  expect((await answer).status()).toBe(200);
  await expect(page.locator("[data-reset-status]")).toHaveAttribute("data-state", "done", { timeout: 60_000 });
});

// The presenter window over Firefox's BroadcastChannel (T6-C1): opened from the stage's More menu, it follows the stage
// and its Next runs the stage's next step. (presenter-window.spec.ts runs in this project as well.)
test("the presenter window follows the stage in Firefox", async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.goto("/v/path-traversal?step=2");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await page.locator("button[data-stage-menu]").click();
  const popup = context.waitForEvent("page");
  await page.locator("button[data-guide-presenter-window]").click();
  const w = await popup;
  await expect(w.locator("[data-pw-connection]")).toHaveText("Connected to the lesson page");
  await expect(w.locator('[data-pw-panel="intro"]')).toBeVisible();
  await w.locator("button[data-pw-next]").click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 1 / 5");
  await expect(w.locator('[data-pw-panel="attack-0"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(w.locator('[data-pw-panel="page-2"]')).toBeVisible();
  // Closed here: a popup left to the context's teardown can trip Playwright's Firefox driver in the next test.
  await w.close();
});

// D1: the mailbox in the Victim pane posts its sign-in with the mail's own Origin in Firefox too.
test("a victim-mail fence opens the mailbox in the Victim pane, signs in with a victim fence, the inbox shows a mail the portal sent, the address bar shows the mail URL, and the page fits", async ({ page }) => {
  for (const size of [{ width: 1280, height: 800 }, { width: 1920, height: 950 }]) await openMailboxInVictim(page, size);
});
