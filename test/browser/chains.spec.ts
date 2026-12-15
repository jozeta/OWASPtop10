// The Chains pages (/chains, /chains/<id>) and Present this chain: the list in display order, a chain's chapters and
// its services line, the replace dialog over another talk, the start flow (the agenda, the marker, the clock, one reset
// per system, chapter 1's Demo on the stage), a failed reset's link, the marker dropped by an agenda edit or End talk,
// forgetful storage, and the layout from 375 to 1280 px. The start-flow tests use inside-the-network, which needs
// no optional service (S-6).
import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";

const NETWORK = "From one webhook form to the cache";
const NETWORK_TALK = {
  v: 1,
  name: NETWORK,
  items: [
    { id: "ssrf-port-scan", modes: ["vulnerable"] },
    { id: "ssrf-link-preview", modes: ["vulnerable"] },
    { id: "ssrf-gopher-redis", modes: ["vulnerable"] },
  ],
  active: true,
};
const OTHER_TALK = { v: 1, name: "Secure coding 101", items: [{ id: "path-traversal", modes: ["vulnerable", "fixed"] }], active: false };
const RUNNING = `Resetting the customer portal before “${NETWORK}”… the containers are restarting.`;
const CHAPTER_1 = /\/v\/ssrf-port-scan\?step=2&mode=vulnerable$/;

const status = (page: Page) => page.locator("p[data-agenda-status]");
const present = (page: Page) => page.getByRole("button", { name: "Present this chain" });

async function stored(page: Page): Promise<{ agenda: unknown; chain: unknown; clock: unknown }> {
  return page.evaluate(() => {
    const get = (k: string) => JSON.parse(localStorage.getItem(k) ?? "null") as unknown;
    return { agenda: get("owasptop10.agenda"), chain: get("owasptop10.chain"), clock: get("owasptop10.talk-clock") };
  });
}

/** A fresh browser on the chain's page; `agenda` (and `chain`) written first when given. */
async function open(page: Page, path: string, agenda?: unknown, chain?: unknown): Promise<void> {
  await page.goto("/chains");
  await page.evaluate(
    ([a, c]) => {
      localStorage.clear();
      if (a !== undefined) localStorage.setItem("owasptop10.agenda", JSON.stringify(a));
      if (c !== undefined) localStorage.setItem("owasptop10.chain", JSON.stringify(c));
    },
    [agenda, chain] as const,
  );
  await page.goto(path);
}

/** Holds every POST /api/reset until `answer`; keeps each request's body. */
async function holdReset(page: Page): Promise<{ bodies: unknown[]; answer: (status: number, body?: unknown) => Promise<void> }> {
  const held: Route[] = [];
  const bodies: unknown[] = [];
  await page.route("**/api/reset", (route) => {
    bodies.push(route.request().postDataJSON());
    held.push(route);
  });
  return {
    bodies,
    answer: async (status, body = {}) => {
      await expect.poll(() => held.length).toBeGreaterThan(0);
      for (const r of held.splice(0)) await r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    },
  };
}

test("/chains lists the three chains in order; a card opens its chain's page with chapters, handoffs and The breach", async ({ page }) => {
  await page.goto("/chains");
  await expect(page).toHaveTitle("Chains · The Broken Lab");
  await expect(page.getByRole("link", { name: "Chains", exact: true })).toBeVisible();
  await expect(page.locator(".chain-link")).toHaveText(["One leaked table", "A sprayed password reads the salary list", NETWORK]);
  await page.getByRole("link", { name: NETWORK }).click();
  await expect(page).toHaveURL(/\/chains\/inside-the-network$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(NETWORK);
  await expect(page.locator(".chain-chapter")).toHaveCount(3);
  await expect(page.locator(".chain-chapter-n")).toHaveText(["Chapter 1", "Chapter 2", "Chapter 3"]);
  await expect(page.locator(".chain-handoff")).toHaveText(["Carries admin.nordvik.internal from chapter 1", "Carries 6379 from chapter 1"]);
  await expect(page.getByRole("heading", { name: "The breach" })).toBeVisible();
  await page.locator(".chain-lesson").first().click();
  await expect(page).toHaveURL(/\/v\/ssrf-port-scan$/);
});

test("the services line: chains 1 and 2 name the language model, inside-the-network names nothing", async ({ page }) => {
  for (const id of ["reused-password", "insider-to-hr"]) {
    await page.goto(`/chains/${id}`);
    const line = page.locator("[data-chain-services]");
    await expect(line).toHaveCount(1);
    // Up: "Needs the language model: running."; down: the start command.
    if ((await line.getAttribute("data-chain-services")) === "up") await expect(line).toHaveText("Needs the language model: running.");
    else await expect(line.locator("code")).toHaveText("docker compose --profile ai up -d llm");
  }
  await page.goto("/chains/inside-the-network");
  await expect(page.locator("[data-chain-services]")).toHaveCount(0);
  await expect(page.locator(".chain-present-text")).toContainText("resets the customer portal first");
});

test("Present this chain with no talk: the agenda, the marker and the clock are written, the portal resets once, and chapter 1 opens on the stage", async ({ page }) => {
  await open(page, "/chains/inside-the-network");
  const reset = await holdReset(page);
  const before = Date.now();
  await present(page).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(status(page)).toHaveText(RUNNING);
  await expect.poll(() => reset.bodies.length).toBe(1);
  expect(reset.bodies[0]).toEqual({ scope: { kind: "variant", id: "ssrf-port-scan" }, page: expect.any(String) });
  const s = await stored(page);
  expect(s.agenda).toEqual(NETWORK_TALK);
  expect(s.chain).toEqual({ v: 1, id: "inside-the-network" });
  expect((s.clock as { talk: number }).talk).toBeGreaterThanOrEqual(before);
  // Held: the page stays until the reset answers.
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/\/chains\/inside-the-network$/);
  await reset.answer(200, { ok: true, restarted: ["portal"] });
  await expect(page).toHaveURL(CHAPTER_1);
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("[data-stage-agenda]")).toHaveText("Chapter 1 of 3");
  // Chapter 1 opens on its chapter slide (P-F14).
  await expect(page.locator('[data-guide-chapter="inside-the-network"]')).toBeVisible();
  await expect(page.locator("[data-guide-count]")).toHaveText("Chapter 1 of 3");
  // One reset in all: ssrf-gopher-redis resets the portal itself when chapter 3 opens.
  expect(reset.bodies.length).toBe(1);
});

test("over another talk it asks first: Cancel and Escape keep the talk; Replace it presents the chain", async ({ page }) => {
  await open(page, "/chains/inside-the-network", OTHER_TALK);
  const dialog = page.getByRole("alertdialog", { name: "Replace your talk “Secure coding 101” with this chain?" });
  await present(page).click();
  await expect(dialog).toBeVisible();
  await expect(present(page)).toHaveAttribute("aria-expanded", "true");
  await expect(present(page)).toHaveAttribute("aria-controls", "chain-replace-confirm");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(present(page)).toBeFocused();
  await expect(present(page)).not.toHaveAttribute("aria-expanded", /.*/);
  await present(page).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(present(page)).toBeFocused();
  expect((await stored(page)).agenda).toEqual(OTHER_TALK);
  expect((await stored(page)).chain).toBeNull();

  const reset = await holdReset(page);
  await present(page).click();
  await dialog.getByRole("button", { name: "Replace it" }).click();
  await expect(dialog).toBeHidden();
  await expect(status(page)).toHaveText(RUNNING);
  expect((await stored(page)).agenda).toEqual(NETWORK_TALK);
  await reset.answer(200, { ok: true });
  await expect(page).toHaveURL(CHAPTER_1);
});

test("the same chain already as the talk: no dialog", async ({ page }) => {
  await open(page, "/chains/inside-the-network", { ...NETWORK_TALK, active: false });
  const reset = await holdReset(page);
  await present(page).click();
  await expect(status(page)).toHaveText(RUNNING);
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await reset.answer(200, { ok: true });
  await expect(page).toHaveURL(CHAPTER_1);
});

test("a failed reset stays on the chain's page with the agenda's failure text and a link that opens chapter 1 without it", async ({ page }) => {
  await open(page, "/chains/inside-the-network");
  const reset = await holdReset(page);
  await present(page).click();
  await expect(status(page)).toHaveText(RUNNING);
  await present(page).click();
  await expect(status(page)).toHaveText("Already resetting. It finishes in a moment.");
  await reset.answer(502, { error: "the resetter didn't answer" });
  await expect(status(page)).toHaveText("Reset failed: the resetter didn't answer. The lesson didn't open. Open it without a reset");
  await expect(page).toHaveURL(/\/chains\/inside-the-network$/);
  expect(reset.bodies.length).toBe(1);
  // The talk is written and started: the link opens chapter 1 in it.
  expect((await stored(page)).chain).toEqual({ v: 1, id: "inside-the-network" });
  const link = status(page).getByRole("link", { name: "Open it without a reset" });
  await expect(link).toHaveAttribute("href", "/v/ssrf-port-scan?step=2&mode=vulnerable");
  await link.click();
  await expect(page).toHaveURL(CHAPTER_1);
  await expect(page.locator("[data-agenda-position]")).toHaveText(`Chapter 1 of 3 · ${NETWORK}`);
});

test("an agenda edit drops the marker; so does End talk", async ({ page }) => {
  const marker = { v: 1, id: "inside-the-network" };
  await open(page, "/agenda", NETWORK_TALK, marker);
  await page.getByRole("group", { name: /^Modes to show for / }).first().getByRole("button", { name: "Fixed" }).click();
  expect((await stored(page)).chain).toBeNull();

  await open(page, "/agenda", NETWORK_TALK, marker);
  await page.getByLabel("Talk name").fill("Renamed");
  expect((await stored(page)).chain).toBeNull();

  await open(page, "/agenda", NETWORK_TALK, marker);
  await page.locator("button[data-agenda-end]").click();
  expect((await stored(page)).chain).toBeNull();
  expect((await stored(page)).agenda).toEqual({ ...NETWORK_TALK, active: false });

  // Only reading the Agenda page keeps it.
  await open(page, "/agenda", NETWORK_TALK, marker);
  await page.reload();
  expect((await stored(page)).chain).toEqual(marker);
});

test("with storage forgetful, Present this chain refuses and says why", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  await page.goto("/chains/inside-the-network");
  let resets = 0;
  await page.route("**/api/reset", (route) => {
    resets += 1;
    return route.abort();
  });
  await present(page).click();
  await expect(status(page)).toHaveText(/^The talk can't start: this browser won't remember the agenda/);
  await expect(page.locator("[data-announce]")).toHaveText(/^The talk can't start: this browser won't remember the agenda/);
  await expect(page).toHaveURL(/\/chains\/inside-the-network$/);
  expect(resets).toBe(0);
});

test("storage that keeps the agenda but refuses the chain's marker: it says so, out loud, and resets nothing", async ({ page }) => {
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      if (key === "owasptop10.chain") throw new DOMException("full", "QuotaExceededError");
      set.call(this, key, value);
    };
  });
  await open(page, "/chains/inside-the-network");
  let resets = 0;
  await page.route("**/api/reset", (route) => {
    resets += 1;
    return route.abort();
  });
  await present(page).click();
  const said = /^This browser kept the talk but not the chain, so the stage wouldn't show its chapter slides\./;
  await expect(status(page)).toHaveText(said);
  await expect(page.locator("[data-announce]")).toHaveText(said);
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/\/chains\/inside-the-network$/);
  expect(resets).toBe(0);
  const after = await stored(page);
  expect(after.chain).toBeNull();
  // The talk is saved but not started (the message says so), and no clock runs.
  expect(after.agenda).toMatchObject({ name: "From one webhook form to the cache", active: false });
  expect(after.clock).toBeNull();
  await expect(status(page)).toContainText("saved on the Agenda page but not started");
});

test("Present this chain has no expanded state until its dialog opens", async ({ page }) => {
  await open(page, "/chains/inside-the-network");
  await expect(present(page)).not.toHaveAttribute("aria-expanded", /.*/);
  await expect(present(page)).not.toHaveAttribute("aria-controls", /.*/);
});

test("a chain whose lesson the lab lacks says so out loud", async ({ page }) => {
  await open(page, "/chains/inside-the-network");
  // The page's chain index names a lesson the lesson index doesn't have.
  await page.locator(`[data-chain-index] li[data-chain="inside-the-network"] li[data-lesson]`).first().evaluate((el) => el.setAttribute("data-lesson", "no-such-lesson"));
  await present(page).click();
  const said = "This chain can't be presented: one of its lessons isn't in this lab.";
  await expect(status(page)).toHaveText(said);
  await expect(page.locator("[data-announce]")).toHaveText(said);
});

test("back to the chain's page from the page cache: no stale Resetting… line", async ({ page }) => {
  await open(page, "/chains/inside-the-network");
  await holdReset(page);
  await present(page).click();
  await expect(status(page)).toHaveText(RUNNING);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(status(page)).toHaveText("");
});

// 430 to 520: the brand shows its name again from 430 px, with about 8 px to spare beside the four links (T2-C1).
for (const width of [375, 430, 480, 520, 768, 1280]) {
  test(`at ${width} px the Chains pages have no sideways scroll, 44 px targets, and the nav on one line`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/chains", "/chains/reused-password", "/chains/inside-the-network"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".chains button, .chain button, .chain-link, .chain-lesson, .crumbs a, .site-nav a")]
          .filter((el) => el.offsetParent !== null)
          .map((el) => ({ what: el.textContent?.trim(), w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height }))
          .filter((x) => x.h < 43.5 || (x.w < 43.5 && x.what !== "")),
      );
      expect(small, path).toEqual([]);
      const tops = await page.locator(".site-nav a").evaluateAll((as) => as.map((a) => Math.round(a.getBoundingClientRect().top)));
      expect(tops).toHaveLength(4);
      expect(new Set(tops).size, `${path}: nav links on one line`).toBe(1);
      // The brand and the nav share the header's one line.
      const brand = (await page.locator(".brand").boundingBox())!;
      const nav = (await page.locator(".site-nav").boundingBox())!;
      expect(Math.abs(brand.y + brand.height / 2 - (nav.y + nav.height / 2)), path).toBeLessThan(4);
    }
  });
}

test("against the real stack: Present this chain resets the portal and opens chapter 1 on the stage", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "/chains/inside-the-network");
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/reset"), { timeout: 200_000 });
  await present(page).click();
  await expect(status(page)).toHaveText(RUNNING);
  expect((await answered).status()).toBe(200);
  await expect(page).toHaveURL(CHAPTER_1, { timeout: 30_000 });
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("[data-stage-agenda]")).toHaveText("Chapter 1 of 3");
  await expect(page.locator('[data-guide-chapter="inside-the-network"]')).toBeVisible();
});
