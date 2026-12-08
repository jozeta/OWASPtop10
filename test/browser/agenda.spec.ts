// The Agenda page (/agenda): build a talk by ticking lessons, order it, choose modes, name it; it survives a
// reload; Export and Import round-trip it; a bad file changes nothing; blocked storage still edits; keyboard
// only works; and the page fits at 375, 768, 1024 and 1280 px with 44 px buttons.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agendaFile } from "../../presenter/client/agenda-model.ts";
import type { Agenda } from "../../presenter/client/agenda-model.ts";
import type { Mode } from "../../packages/trace/src/types.ts";

const LESSONS = {
  "path-traversal": "A policy viewer that opens any file on the server",
  "sqli-auth-bypass": "Logging in without a password",
  "idor-invoice-id": "Reading someone else's invoice by its number",
} as const;
const NAME = "Secure coding 101";

const rows = (page: Page) => page.locator("ol[data-agenda-list] > li[data-agenda-item]");
const status = (page: Page) => page.locator("p[data-agenda-status]");
const pick = (page: Page, id: keyof typeof LESSONS) => page.locator(`input[data-agenda-pick][value="${id}"]`);

/** The agenda as the page shows it: the name field, the rows in order, each row's pressed modes. */
async function shown(page: Page): Promise<Agenda> {
  const name = await page.locator("input[data-agenda-name]").inputValue();
  const items = await rows(page).evaluateAll((lis) =>
    lis.map((li) => ({
      id: (li as HTMLElement).dataset["id"] ?? "",
      modes: [...li.querySelectorAll<HTMLElement>("[data-agenda-mode][aria-pressed='true']")].map((b) => b.dataset["agendaMode"] as Mode),
    })),
  );
  return { name, items, active: false };
}

async function fresh(page: Page): Promise<void> {
  await page.goto("/agenda");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("p[data-agenda-empty]")).toBeVisible();
}

/** path-traversal, sqli-auth-bypass, idor-invoice-id ticked; the third moved up; naive off for sqli; named. */
async function buildTalk(page: Page): Promise<void> {
  for (const id of Object.keys(LESSONS) as (keyof typeof LESSONS)[]) {
    await pick(page, id).check();
    await expect(status(page)).toHaveText(`Added ${LESSONS[id]}.`);
  }
  await expect(rows(page)).toHaveCount(3);
  await page.getByRole("button", { name: `Move ${LESSONS["idor-invoice-id"]} up` }).click();
  await expect(status(page)).toHaveText(`Moved ${LESSONS["idor-invoice-id"]} to position 2.`);
  await expect(page.getByRole("button", { name: `Move ${LESSONS["idor-invoice-id"]} up` })).toBeFocused();
  const sqli = page.getByRole("group", { name: `Modes to show for ${LESSONS["sqli-auth-bypass"]}` });
  await sqli.getByRole("button", { name: "Naive fix" }).click();
  await expect(sqli.getByRole("button", { name: "Naive fix" })).toHaveAttribute("aria-pressed", "false");
  await page.getByLabel("Talk name").fill(NAME);
}

const expected: Agenda = {
  name: NAME,
  items: [
    { id: "path-traversal", modes: ["vulnerable", "naive", "fixed"] },
    { id: "idor-invoice-id", modes: ["vulnerable", "naive", "fixed"] },
    { id: "sqli-auth-bypass", modes: ["vulnerable", "fixed"] },
  ],
  active: false,
};

test("an agenda built by ticking, moving, a mode toggle and a name survives a reload", async ({ page }) => {
  await fresh(page);
  await expect(page).toHaveTitle("Agenda · The Broken Lab");
  await expect(page.locator("button[data-agenda-start]")).toHaveAttribute("aria-disabled", "true");
  await buildTalk(page);
  expect(await shown(page)).toEqual(expected);
  await expect(page.locator("button[data-agenda-start]")).not.toHaveAttribute("aria-disabled", "true");
  await page.reload();
  expect(await shown(page)).toEqual(expected);
  await expect(pick(page, "path-traversal")).toBeChecked();
  await expect(page.locator(".agenda-num")).toHaveText(["1", "2", "3"]);
  // Unticking removes the lesson.
  await pick(page, "path-traversal").uncheck();
  await expect(status(page)).toHaveText(`Removed ${LESSONS["path-traversal"]}.`);
  await expect(rows(page)).toHaveCount(2);
});

test("Export downloads agenda-<slug>.json, the agenda as shown; Import of it after Clear restores it", async ({ page }) => {
  await fresh(page);
  await buildTalk(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("button[data-agenda-export]").click()]);
  expect(download.suggestedFilename()).toBe("agenda-secure-coding-101.json");
  const file = await download.path();
  const text = await readFile(file, "utf8");
  expect(text).toBe(agendaFile(await shown(page)));
  expect(text).toBe(agendaFile(expected));

  await page.locator("button[data-agenda-clear]").click();
  const confirm = page.getByRole("alertdialog", { name: "Clear the agenda?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await confirm.getByRole("button", { name: "Clear the agenda" }).click();
  await expect(confirm).toBeHidden();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator("p[data-agenda-empty]")).toHaveText("No lessons yet. Tick lessons under Lessons to add them.");
  await expect(page.getByLabel("Talk name")).toHaveValue("");

  await page.locator("input[data-agenda-import]").setInputFiles(file);
  await expect(status(page)).toHaveText(`Imported “${NAME}”: 3 lessons.`);
  expect(await shown(page)).toEqual(expected);
  await page.reload();
  expect(await shown(page)).toEqual(expected);
});

test("Import of a file with an unknown lesson shows its error and keeps the agenda", async ({ page }) => {
  await fresh(page);
  await buildTalk(page);
  const dir = await mkdtemp(join(tmpdir(), "agenda-"));
  const bad = join(dir, "agenda-bad.json");
  await writeFile(bad, `${JSON.stringify({ format: "the-broken-lab/agenda", version: 1, name: "Other", lessons: [{ id: "path-traversal" }, { id: "no-such-lesson" }] }, null, 2)}\n`);
  await page.locator("input[data-agenda-import]").setInputFiles(bad);
  await expect(status(page)).toHaveText('Not imported: Lesson 2: "no-such-lesson" isn\'t a lesson in this lab. The agenda is unchanged.');
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(status(page)).toHaveAttribute("role", "status");
  expect(await shown(page)).toEqual(expected);
});

test("with localStorage blocked the page still edits, in memory, and says it won't remember", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/agenda");
  await expect(page.locator("[data-agenda-storage-note]")).toHaveText("This browser won't remember the agenda. Export it to keep it.");
  await expect(page.locator("[data-agenda-storage-note]")).toBeVisible();
  await buildTalk(page);
  expect(await shown(page)).toEqual(expected);
  await page.getByRole("button", { name: `Remove ${LESSONS["path-traversal"]}` }).click();
  await expect(status(page)).toHaveText(`Removed ${LESSONS["path-traversal"]}.`);
  // Focus goes to the neighbour's Remove.
  await expect(page.getByRole("button", { name: `Remove ${LESSONS["idor-invoice-id"]}` })).toBeFocused();
  expect(errors).toEqual([]);
});

test("keyboard only: Tab from the name through the rows, Space on Up, Enter on a checkbox, with visible focus", async ({ page }) => {
  await fresh(page);
  const focusVisible = () => page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return false;
    const s = getComputedStyle(el);
    return el.matches(":focus-visible") && s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2;
  });
  // Enter ticks a lesson, as Space does.
  await pick(page, "path-traversal").focus();
  await page.keyboard.press("Enter");
  await expect(pick(page, "path-traversal")).toBeChecked();
  await pick(page, "sqli-auth-bypass").focus();
  await page.keyboard.press("Space");
  await expect(rows(page)).toHaveCount(2);
  expect(await focusVisible()).toBe(true);

  await page.getByLabel("Talk name").focus();
  await page.keyboard.type(NAME);
  // Tab order: the first row's title link, its three mode toggles, Up, Down, Remove; then the second row.
  const order: string[] = [];
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    expect(await focusVisible(), `focus visible at tab ${i + 1}`).toBe(true);
    order.push(await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const li = el.closest<HTMLElement>("li[data-agenda-item]");
      return `${li?.dataset["id"] ?? "-"}:${el.getAttribute("aria-label") ?? el.textContent ?? ""}`;
    }));
  }
  expect(order).toEqual([
    `path-traversal:${LESSONS["path-traversal"]}`,
    "path-traversal:Vulnerable",
    "path-traversal:Naive fix",
    "path-traversal:Fixed",
    `path-traversal:Move ${LESSONS["path-traversal"]} up`,
    `path-traversal:Move ${LESSONS["path-traversal"]} down`,
    `path-traversal:Remove ${LESSONS["path-traversal"]}`,
    `sqli-auth-bypass:${LESSONS["sqli-auth-bypass"]}`,
    "sqli-auth-bypass:Vulnerable",
    "sqli-auth-bypass:Naive fix",
    "sqli-auth-bypass:Fixed",
    `sqli-auth-bypass:Move ${LESSONS["sqli-auth-bypass"]} up`,
    `sqli-auth-bypass:Move ${LESSONS["sqli-auth-bypass"]} down`,
    `sqli-auth-bypass:Remove ${LESSONS["sqli-auth-bypass"]}`,
  ]);
  // Space on the second row's Up moves it first; focus stays on its Up.
  await page.getByRole("button", { name: `Move ${LESSONS["sqli-auth-bypass"]} up` }).focus();
  await page.keyboard.press("Space");
  await expect(rows(page).first()).toHaveAttribute("data-id", "sqli-auth-bypass");
  await expect(page.getByRole("button", { name: `Move ${LESSONS["sqli-auth-bypass"]} up` })).toBeFocused();
  await expect(page.getByRole("button", { name: `Move ${LESSONS["sqli-auth-bypass"]} up` })).toHaveAttribute("aria-disabled", "true");
  await expect(status(page)).toHaveText(`Moved ${LESSONS["sqli-auth-bypass"]} to position 1.`);
  // Clear's confirmation: Escape closes it and gives focus back to Clear.
  await page.locator("button[data-agenda-clear]").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(page.locator("button[data-agenda-clear]")).toBeFocused();
  await expect(rows(page)).toHaveCount(2);
});

test("Start talk marks the agenda active and opens the first lesson's step 1 in its first planned mode", async ({ page }) => {
  await fresh(page);
  await pick(page, "sqli-auth-bypass").check();
  const sqli = page.getByRole("group", { name: `Modes to show for ${LESSONS["sqli-auth-bypass"]}` });
  await sqli.getByRole("button", { name: "Vulnerable" }).click();
  await page.locator("button[data-agenda-start]").click();
  await expect(page).toHaveURL(/\/v\/sqli-auth-bypass\?step=1&mode=naive$/);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("owasptop10.agenda") ?? "null"));
  expect(stored.active).toBe(true);
  await page.goto("/agenda");
  await expect(page.locator("button[data-agenda-end]")).toBeVisible();
  await page.locator("button[data-agenda-end]").click();
  await expect(page.locator("button[data-agenda-end]")).toBeHidden();
  expect((await page.evaluate(() => JSON.parse(localStorage.getItem("owasptop10.agenda") ?? "null"))).active).toBe(false);
});

for (const width of [375, 768, 1024, 1280]) {
  test(`at ${width} px the Agenda page has no sideways scroll and every button is at least 44 px high`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await fresh(page);
    await buildTalk(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".agenda button, .agenda .agenda-import label, .agenda-pick label, .agenda-field input")]
        .filter((el) => el.offsetParent !== null)
        .map((el) => ({ what: el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName, h: el.getBoundingClientRect().height }))
        .filter((x) => x.h < 43.5),
    );
    expect(small).toEqual([]);
    // Two columns from 1024, the talk first below it.
    const talk = (await page.locator(".agenda-talk").boundingBox())!;
    const lessons = (await page.locator(".agenda-lessons").boundingBox())!;
    if (width >= 1024) expect(lessons.x).toBeGreaterThan(talk.x + talk.width - 1);
    else expect(lessons.y).toBeGreaterThanOrEqual(talk.y + talk.height - 1);
  });
}
