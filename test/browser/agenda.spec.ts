// The Agenda page (/agenda): build a talk by ticking lessons, order it, choose modes, name it; it survives a
// reload; Export and Import round-trip it; a bad file changes nothing; blocked storage still edits; keyboard
// only works; and the page fits at 375, 768, 1024 and 1280 px with 44 px buttons.
import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agendaFile } from "../../presenter/client/agenda-model.ts";
import type { Agenda } from "../../presenter/client/agenda-model.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";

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

test("Import during a started talk keeps the talk started", async ({ page }) => {
  await fresh(page);
  await buildTalk(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("button[data-agenda-export]").click()]);
  const file = await download.path();
  await page.locator("button[data-agenda-start]").click();
  await page.waitForURL(/\/v\//);
  await page.goto("/agenda");
  const active = () => page.evaluate(() => JSON.parse(localStorage.getItem("owasptop10.agenda") ?? "{}").active);
  await expect.poll(active).toBe(true);
  await page.locator("input[data-agenda-import]").setInputFiles(file);
  await expect(status(page)).toHaveText(`Imported “${NAME}”: 3 lessons.`);
  expect(await active()).toBe(true);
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
      [...document.querySelectorAll<HTMLElement>(".agenda button, .agenda .agenda-import label, .agenda-pick label, .agenda-field input, .agenda-item-title")]
        .filter((el) => el.offsetParent !== null)
        .map((el) => ({ what: el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName, h: el.getBoundingClientRect().height }))
        .filter((x) => x.h < 43.5),
    );
    expect(small).toEqual([]);
    // The header's links (Labs, Agenda, About) are 44 px both ways, also at 375 where their padding tightens.
    const narrow = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".site-nav a")]
        .map((el) => ({ what: el.textContent?.trim(), w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height }))
        .filter((x) => x.w < 43.5 || x.h < 43.5),
    );
    expect(narrow).toEqual([]);
    // Two columns from 1024, the talk first below it.
    const talk = (await page.locator(".agenda-talk").boundingBox())!;
    const lessons = (await page.locator(".agenda-lessons").boundingBox())!;
    if (width >= 1024) expect(lessons.x).toBeGreaterThan(talk.x + talk.width - 1);
    else expect(lessons.y).toBeGreaterThanOrEqual(talk.y + talk.height - 1);
  });
}

// ---- moving through the talk: Lesson n of N, N and Shift+N, the recap's Next lesson (Task 3) ----------------------

const TALK: Agenda = {
  name: NAME,
  items: [
    { id: "path-traversal", modes: ["vulnerable", "naive", "fixed"] },
    { id: "sqli-auth-bypass", modes: ["naive", "fixed"] },
    { id: "idor-invoice-id", modes: ["vulnerable", "fixed"] },
  ],
  active: true,
};

/** Stores an agenda as the Agenda page would (its storage shape, R1), then leaves the page. */
async function storeTalk(page: Page, a: Agenda = TALK): Promise<void> {
  await page.goto("/agenda");
  await page.evaluate((x) => localStorage.setItem("owasptop10.agenda", JSON.stringify({ v: 1, name: x.name, items: x.items, active: x.active })), a);
}

const bar = (page: Page) => page.locator("[data-agenda-bar]");
const barNext = (page: Page) => page.locator("button[data-agenda-next]");
const barPrev = (page: Page) => page.locator("button[data-agenda-prev]");

test("Start talk opens path-traversal's What with Lesson 1 of 3; N opens lesson 2 in its first mode; Shift+N comes back", async ({ page }) => {
  await fresh(page);
  for (const id of Object.keys(LESSONS) as (keyof typeof LESSONS)[]) await pick(page, id).check();
  const sqli = page.getByRole("group", { name: `Modes to show for ${LESSONS["sqli-auth-bypass"]}` });
  await sqli.getByRole("button", { name: "Vulnerable" }).click();
  await page.getByLabel("Talk name").fill(NAME);
  await page.locator("button[data-agenda-start]").click();
  await expect(page).toHaveURL(/\/v\/path-traversal\?step=1&mode=vulnerable$/);
  await expect(bar(page)).toBeVisible();
  await expect(page.locator("[data-agenda-position]")).toHaveText(`Lesson 1 of 3 · ${NAME}`);
  await expect(page.locator("[data-agenda-modes]")).toHaveText("Modes: Vulnerable · Naive fix · Fixed");
  await expect(barNext(page)).toHaveText("Next lesson");
  await expect(barNext(page)).toHaveAccessibleDescription(`Next: ${LESSONS["sqli-auth-bypass"]}`);
  await expect(barNext(page)).toHaveAttribute("aria-keyshortcuts", "N");
  await expect(barPrev(page)).toHaveAttribute("aria-disabled", "true");
  await expect(barPrev(page)).toHaveAttribute("aria-keyshortcuts", "Shift+N");
  await expect(page.locator("[data-agenda-key]")).toBeVisible();
  // Shift+N on the first lesson does nothing.
  await page.locator("main").focus();
  await page.keyboard.press("Shift+N");
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/v\/path-traversal\?step=1&mode=vulnerable$/);
  await page.keyboard.press("n");
  await expect(page).toHaveURL(/\/v\/sqli-auth-bypass\?step=1&mode=naive$/);
  await expect(page.locator("[data-agenda-position]")).toHaveText(`Lesson 2 of 3 · ${NAME}`);
  await expect(page.locator("[data-agenda-modes]")).toHaveText("Modes: Naive fix · Fixed");
  await expect(barPrev(page)).not.toHaveAttribute("aria-disabled", /.*/);
  await page.locator("main").focus();
  await page.keyboard.press("Shift+N");
  await expect(page).toHaveURL(/\/v\/path-traversal\?step=1&mode=vulnerable$/);
});

test("with the single-key switch off N does nothing, and the bar's buttons still move", async ({ page }) => {
  await storeTalk(page);
  await page.addInitScript(() => localStorage.setItem("owasptop10.shortcuts", "0"));
  await page.goto("/v/sqli-auth-bypass?step=1&mode=naive");
  await expect(barNext(page)).toBeVisible();
  await expect(barNext(page)).not.toHaveAttribute("aria-keyshortcuts", /.*/);
  await page.locator("main").focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Shift+N");
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/\/v\/sqli-auth-bypass\?step=1&mode=naive$/);
  await barNext(page).click();
  await expect(page).toHaveURL(/\/v\/idor-invoice-id\?step=1&mode=vulnerable$/);
  await expect(page.locator("[data-agenda-position]")).toHaveText(`Lesson 3 of 3 · ${NAME}`);
  await expect(barNext(page)).toHaveText("End of the talk");
  await barPrev(page).click();
  await expect(page).toHaveURL(/\/v\/sqli-auth-bypass\?step=1&mode=naive$/);
});

test("the last lesson's Next is the end of the talk: the Agenda page", async ({ page }) => {
  await storeTalk(page);
  await page.goto("/v/idor-invoice-id?step=3&mode=fixed");
  await page.locator("main").focus();
  await page.keyboard.press("n");
  await expect(page).toHaveURL(/\/agenda$/);
});

test("a lesson not in the agenda, or a talk not started, has no bar, and N there does nothing", async ({ page }) => {
  await storeTalk(page);
  for (const path of ["/v/sqli-error-based?step=1", "/c/A03", "/about"]) {
    await page.goto(path);
    await expect(bar(page)).toHaveCount(path.startsWith("/v/") ? 1 : 0);
    if (path.startsWith("/v/")) await expect(bar(page)).toBeHidden();
    await page.locator("main").focus();
    await page.keyboard.press("n");
    await page.waitForTimeout(300);
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(path);
  }
  await storeTalk(page, { ...TALK, active: false });
  await page.goto("/v/path-traversal?step=1");
  await expect(bar(page)).toBeHidden();
  await expect(page.locator("[data-agenda-key]")).toBeHidden();
});

test("with storage forgetful, Start talk refuses and says why", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  await page.goto("/agenda");
  await pick(page, "path-traversal").check();
  await page.locator("button[data-agenda-start]").click();
  await expect(status(page)).toHaveText(/^The talk can't start: this browser won't remember the agenda/);
  await expect(status(page)).toHaveAttribute("data-state", "error");
  await expect(page).toHaveURL(/\/agenda$/);
});

test("at 1280 in projector mode the bar is one line; at 375 it has no sideways scroll and 44 px buttons", async ({ page }) => {
  await storeTalk(page);
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/v/sqli-auth-bypass?step=2&mode=naive");
  await expect(bar(page)).toBeVisible();
  const oneLine = await page.evaluate(() => {
    const b = document.querySelector<HTMLElement>("[data-agenda-bar]")!;
    const kids = [...b.querySelectorAll<HTMLElement>(".agenda-bar-pos, button")].map((e) => e.getBoundingClientRect());
    const tops = kids.map((r) => Math.round(r.top + r.height / 2));
    return Math.max(...tops) - Math.min(...tops) <= 4 && b.getBoundingClientRect().height <= 52;
  });
  expect(oneLine).toBe(true);
  // Projector mode's column keeps the count; the name and the modes give way.
  await expect(page.locator(".agenda-bar-count")).toHaveText("Lesson 2 of 3");
  await expect(page.locator("[data-agenda-modes]")).toBeHidden();
  // R5: the unplanned mode stays usable, marked.
  await expect(page.locator('[data-switch] a[data-mode="vulnerable"]')).toHaveAttribute("data-unplanned", "");
  await expect(page.locator('[data-switch] a[data-mode="naive"]')).not.toHaveAttribute("data-unplanned", /.*/);
  // The mark is a dashed underline, not paler text: 4.5:1 against the page in both themes.
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const r = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-switch] a[data-unplanned]:not([aria-current])')!;
      const rgb = (c: string): number[] => {
        const c2 = document.createElement("canvas").getContext("2d")!;
        c2.fillStyle = "#000";
        c2.fillStyle = c;
        c2.fillRect(0, 0, 1, 1);
        return [...c2.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const lum = (v: number[]) => v.map((x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i]!, 0);
      let bg: HTMLElement | null = el;
      while (bg && /^rgba\(.*, 0\)$|^transparent$/.test(getComputedStyle(bg).backgroundColor)) bg = bg.parentElement;
      const cs = getComputedStyle(el);
      const [hi, lo] = [lum(rgb(cs.color)), lum(rgb(getComputedStyle(bg ?? document.body).backgroundColor))].sort((x, y) => y - x);
      return { ratio: (hi! + 0.05) / (lo! + 0.05), line: cs.textDecorationLine, style: cs.textDecorationStyle };
    });
    expect(r.ratio, colorScheme).toBeGreaterThanOrEqual(4.5);
    expect(r.line).toBe("underline");
    expect(r.style).toBe("dashed");
  }
  await page.emulateMedia({ colorScheme: null });
  await page.locator('[data-switch] a[data-mode="vulnerable"]').click();
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", "vulnerable");
  await expect(page.locator("section.lesson")).toHaveAttribute("data-mode", "vulnerable");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/v/sqli-auth-bypass?step=1&mode=naive");
  await expect(bar(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  for (const b of [barPrev(page), barNext(page)]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  // The position line above two full-width buttons.
  const pos = (await page.locator(".agenda-bar-where").boundingBox())!;
  const prev = (await barPrev(page).boundingBox())!;
  const nxt = (await barNext(page).boundingBox())!;
  expect(prev.y).toBeGreaterThanOrEqual(pos.y + pos.height - 1);
  expect(Math.abs(prev.y - nxt.y)).toBeLessThanOrEqual(1);
});

/** Next on the stage, then wait until the step has finished. */
async function stageStep(page: Page): Promise<void> {
  await page.locator("button[data-guide-next]").click();
  await expect(page.locator("button[data-guide-next]")).not.toHaveAttribute("aria-disabled", "true", { timeout: 130_000 });
}

test("on the stage: Lesson 1 of 3 in the bar, the page bar hidden, N opens lesson 2's Demo with the stage, Shift+N comes back", async ({ page }) => {
  await storeTalk(page, { ...TALK, items: [TALK.items[0]!, { id: "sqli-auth-bypass", modes: ["vulnerable", "fixed"] }, TALK.items[2]!] });
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/v/path-traversal?step=2&mode=vulnerable");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("[data-stage-agenda]")).toHaveText("Lesson 1 of 3");
  await expect(page.locator("[data-stage-agenda]")).toBeVisible();
  // F5: the page's bar is not on the stage; only Back, Next and More are buttons there.
  await expect(bar(page)).toBeHidden();
  const visible = await page.locator("button:visible").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent?.trim()));
  expect(visible.sort()).toEqual(["Back", "More", "Next"]);
  await page.keyboard.press("n");
  await expect(page).toHaveURL(/\/v\/sqli-auth-bypass\?step=2&mode=vulnerable$/);
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("[data-stage-agenda]")).toHaveText("Lesson 2 of 3");
  await page.keyboard.press("Shift+N");
  await expect(page).toHaveURL(/\/v\/path-traversal\?step=2&mode=vulnerable$/);
  await expect(page.locator("#guide")).toBeVisible();
  // At 480 px and below the bar has no room for the position.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator("[data-stage-agenda]")).toBeHidden();
});

test("the recap's Next lesson opens lesson 2's Demo with the stage; the last lesson's says End of the talk and opens the Agenda", async ({ page }) => {
  test.setTimeout(300_000);
  await storeTalk(page, { ...TALK, items: [TALK.items[0]!, { id: "sqli-auth-bypass", modes: ["vulnerable", "fixed"] }, TALK.items[2]!] });
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/v/path-traversal?step=2&mode=vulnerable");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  const row = page.locator("[data-guide-next-lesson-row]");
  await expect(row).toBeHidden();
  for (let i = 0; i < 3; i++) await stageStep(page);
  await page.locator("button[data-guide-next]").click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 4 / 5");
  await expect(row).toBeHidden();
  await page.locator("button[data-guide-next]").click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 5 / 5");
  const button = page.locator("button[data-guide-next-lesson]");
  await expect(button).toBeVisible();
  await expect(button).toHaveText(`Next lesson: ${LESSONS["sqli-auth-bypass"]}`);
  // F6: the presenter's real cursor shows over it.
  expect(await button.evaluate((el) => getComputedStyle(el).cursor)).toBe("pointer");
  // → on the recap still does nothing (no accidental move).
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/v\/path-traversal\?step=2/);
  await button.click();
  await expect(page).toHaveURL(/\/v\/sqli-auth-bypass\?step=2&mode=vulnerable$/);
  await expect(page.locator("#guide")).toBeVisible();
  // The last lesson: its recap's button ends the talk (checked without walking its six steps).
  await page.goto("/v/idor-invoice-id?step=2&mode=vulnerable");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("[data-stage-agenda]")).toHaveText("Lesson 3 of 3");
  await expect(button).toHaveText("End of the talk");
  await button.dispatchEvent("click");
  await expect(page).toHaveURL(/\/agenda$/);
});

// ---- the automatic Reset before a reset-before lesson (Task 4, R8) -------------------------------------------------

const LOG_INJECTION = "A forged sign-in in the log";
const RESET_TALK: Agenda = {
  name: NAME,
  items: [TALK.items[0]!, { id: "log-injection", modes: ["vulnerable", "fixed"] }, TALK.items[2]!],
  active: true,
};
const RUNNING = `Resetting the intranet before “${LOG_INJECTION}”… the containers are restarting.`;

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

test("N to a reset-before lesson resets its system first: the variant scope, the running text, and the lesson opens only after the reset", async ({ page }) => {
  await storeTalk(page, RESET_TALK);
  await page.goto("/v/path-traversal?step=1&mode=vulnerable");
  await expect(barNext(page)).toHaveText("Next lesson");
  await expect(barNext(page)).toHaveAccessibleDescription(`Next: ${LOG_INJECTION}`);
  const reset = await holdReset(page);
  await page.locator("main").focus();
  await page.keyboard.press("n");
  await expect(page.locator("p[data-agenda-status]")).toHaveText(RUNNING);
  await expect.poll(() => reset.bodies.length).toBe(1);
  const body = reset.bodies[0] as { scope: unknown; page: unknown };
  expect(Object.keys(body).sort()).toEqual(["page", "scope"]);
  expect(body.scope).toEqual({ kind: "variant", id: "log-injection" });
  expect(typeof body.page).toBe("string");
  // Held: the page stays.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/v\/path-traversal\?step=1&mode=vulnerable$/);
  await reset.answer(200, { ok: true });
  await expect(page).toHaveURL(/\/v\/log-injection\?step=1&mode=vulnerable$/);
  await expect(page.locator("[data-agenda-position]")).toHaveText(`Lesson 2 of 3 · ${NAME}`);
});

test("a second N while resetting sends nothing: one request, one navigation", async ({ page }) => {
  await storeTalk(page, RESET_TALK);
  await page.goto("/v/path-traversal?step=1&mode=vulnerable");
  const reset = await holdReset(page);
  const arrivals: string[] = [];
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame() && f.url().includes("/v/log-injection")) arrivals.push(f.url());
  });
  await page.locator("main").focus();
  await page.keyboard.press("n");
  await expect(page.locator("p[data-agenda-status]")).toHaveText(RUNNING);
  await page.keyboard.press("n");
  await expect(page.locator("p[data-agenda-status]")).toHaveText("Already resetting. It finishes in a moment.");
  await barNext(page).click();
  await page.waitForTimeout(500);
  expect(reset.bodies.length).toBe(1);
  await reset.answer(200, { ok: true });
  await expect(page).toHaveURL(/\/v\/log-injection\?step=1&mode=vulnerable$/);
  await page.waitForTimeout(800);
  expect(reset.bodies.length).toBe(1);
  expect(arrivals.length).toBe(1);
});

test("a failed automatic Reset stays on the page, says why, and links the lesson to open it without a reset", async ({ page }) => {
  await storeTalk(page, RESET_TALK);
  await page.goto("/v/path-traversal?step=1&mode=vulnerable");
  const reset = await holdReset(page);
  await page.locator("main").focus();
  await page.keyboard.press("n");
  await expect(page.locator("p[data-agenda-status]")).toHaveText(RUNNING);
  await reset.answer(502, { error: "the resetter didn't answer" });
  const st = page.locator("p[data-agenda-status]");
  await expect(st).toHaveText("Reset failed: the resetter didn't answer. The lesson didn't open. Open it without a reset");
  await expect(page).toHaveURL(/\/v\/path-traversal\?step=1&mode=vulnerable$/);
  const link = st.getByRole("link", { name: "Open it without a reset" });
  await expect(link).toHaveAttribute("href", "/v/log-injection?step=1&mode=vulnerable");
  await link.click();
  await expect(page).toHaveURL(/\/v\/log-injection\?step=1&mode=vulnerable$/);
  expect(reset.bodies.length).toBe(1);
});

test("from the stage the reset's status shows in the stage bar and the next Demo opens with the stage", async ({ page }) => {
  await storeTalk(page, RESET_TALK);
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/v/path-traversal?step=2&mode=vulnerable");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  const reset = await holdReset(page);
  await page.keyboard.press("n");
  await expect(page.locator("[data-stage-agenda]")).toHaveText(RUNNING);
  await expect(page.locator("[data-stage-agenda]")).toBeVisible();
  await reset.answer(200, { ok: true });
  await expect(page).toHaveURL(/\/v\/log-injection\?step=2&mode=vulnerable$/);
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("[data-stage-agenda]")).toHaveText("Lesson 2 of 3");
  expect(reset.bodies).toEqual([{ scope: { kind: "variant", id: "log-injection" }, page: expect.any(String) }]);
});

test("on the stage at 480 px a failed automatic Reset is announced, and its text and link show in the stage bar", async ({ page }) => {
  await storeTalk(page, RESET_TALK);
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/v/path-traversal?step=2&mode=vulnerable");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  await page.setViewportSize({ width: 480, height: 800 });
  // The phone's bar has no room for "Lesson n of N".
  await expect(page.locator("[data-stage-agenda]")).toBeHidden();
  const reset = await holdReset(page);
  await page.keyboard.press("n");
  await expect(page.locator("[data-announce]")).toHaveText(RUNNING);
  await reset.answer(502, { error: "the resetter didn't answer" });
  const failed = "Reset failed: the resetter didn't answer. The lesson didn't open.";
  await expect(page.locator("[data-announce]")).toHaveText(failed);
  const st = page.locator("[data-stage-agenda]");
  await expect(st).toBeVisible();
  await expect(st).toHaveText(`${failed} Open it without a reset`);
  const link = st.getByRole("link", { name: "Open it without a reset" });
  await expect(link).toBeVisible();
  // Whole on screen (the fixed bar grows upwards), with the bar's buttons, and nothing scrolls sideways.
  await expect(st).toBeInViewport({ ratio: 1 });
  for (const name of ["Back", "More", "Next"]) await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await expect(page).toHaveURL(/\/v\/path-traversal\?step=2&mode=vulnerable$/);
  await link.click();
  await expect(page).toHaveURL(/\/v\/log-injection\?step=2&mode=vulnerable$/);
});

test("against the real stack: N resets the intranet and lands on log-injection", async ({ page }) => {
  test.setTimeout(240_000);
  await storeTalk(page, RESET_TALK);
  await page.goto("/v/path-traversal?step=1&mode=vulnerable");
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/reset"), { timeout: 200_000 });
  await page.locator("main").focus();
  await page.keyboard.press("n");
  await expect(page.locator("p[data-agenda-status]")).toHaveText(RUNNING);
  expect((await answered).status()).toBe(200);
  await expect(page).toHaveURL(/\/v\/log-injection\?step=1&mode=vulnerable$/, { timeout: 30_000 });
  await expect(page.locator("[data-agenda-position]")).toHaveText(`Lesson 2 of 3 · ${NAME}`);
});

test("a reset-before lesson carries the Resets first badge, described, in the picker and in the talk's rows", async ({ page }) => {
  await fresh(page);
  await expect(page.locator("#pick-log-injection")).toHaveAttribute("aria-describedby", "agenda-resets-desc");
  await expect(page.locator("#pick-log-injection")).toHaveAccessibleDescription("Resets its system before it opens.");
  await expect(page.locator('label[for="pick-log-injection"] .agenda-badge')).toHaveText("Resets first");
  await page.locator("#pick-log-injection").check();
  await pick(page, "path-traversal").check();
  await expect(rows(page).locator(".agenda-badge")).toHaveCount(1);
  const row = rows(page).first();
  await expect(row).toHaveAttribute("data-id", "log-injection");
  await expect(row.locator(".agenda-badge")).toHaveText("Resets first");
  await expect(row.locator(".agenda-item-title")).toHaveAccessibleDescription("Resets its system before it opens.");
});

test("Start talk whose first lesson's Reset fails keeps the talk started: End talk shows, and an edit keeps it active", async ({ page }) => {
  await storeTalk(page, { name: NAME, items: [{ id: "log-injection", modes: ["vulnerable", "fixed"] }, TALK.items[0]!], active: false });
  await page.goto("/agenda");
  const reset = await holdReset(page);
  await page.locator("[data-agenda-start]").click();
  await reset.answer(502, { error: "the resetter didn't answer" });
  await expect(page.locator("p[data-agenda-status]")).toContainText("The lesson didn't open.");
  await expect(page).toHaveURL(/\/agenda$/);
  await expect(page.locator("[data-agenda-end]")).toBeVisible();
  await page.locator("#agenda-name").fill(`${NAME} (rehearsal)`);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("owasptop10.agenda") ?? "null"));
  expect(stored.active).toBe(true);
  expect(stored.name).toBe(`${NAME} (rehearsal)`);
});

test("the Resets first badge's text meets 4.5:1 on its tint, light and dark", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto("/agenda");
    const ratio = await page.locator('label[for="pick-log-injection"] .agenda-badge').evaluate((el) => {
      // rgb()/rgba() in 0 to 255, or color-mix's color(srgb r g b / a) in 0 to 1.
      const rgba = (c: string) => {
        const n = (c.match(/[\d.]+/g) ?? []).map(Number);
        return c.startsWith("color(srgb") ? [n[0]! * 255, n[1]! * 255, n[2]! * 255, n[3] ?? 1] : n;
      };
      const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i]! * (top[3] ?? 1) + under[i]! * (1 - (top[3] ?? 1)));
      const layers: number[][] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if ((c[3] ?? 1) > 0) {
          layers.push(c);
          if ((c[3] ?? 1) >= 1) break;
        }
      }
      let bg = [255, 255, 255];
      for (const l of layers.reverse()) bg = over(l, bg);
      const fg = over(rgba(getComputedStyle(el).color), bg);
      const lum = (c: number[]) => {
        const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
      };
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      return (a! + 0.05) / (b! + 0.05);
    });
    expect(ratio, colorScheme).toBeGreaterThanOrEqual(4.5);
  }
});

// The grouping toggle: one grouping per lab, one checkbox per lesson in any grouping, moved, never copied.
const LAB_2021 = "owasp-top10-2021";
const LAB_2025 = "owasp-top10-2025";
const LAB_API = "owasp-api-top10-2023";
const LAB_LLM = "owasp-llm-top10-2025";
const LAB_CICD = "owasp-cicd-top10";
const LAB_IDS = [LAB_2021, LAB_2025, LAB_API, LAB_LLM, LAB_CICD];
const grouping = (page: Page, labId: string) => page.locator(`[data-agenda-grouping="${labId}"]`);
const GROUPING_LABEL: Record<string, string> = { "2021": "2021 edition", "2025": "2025 edition", api: "API Security 2023", llm: "LLM Top 10 2025", cicd: "CI/CD Top 10" };
const editionRadio = (page: Page, edition: "2021" | "2025" | "api" | "llm" | "cicd") =>
  page.getByRole("group", { name: "Group lessons by" }).getByRole("radio", { name: GROUPING_LABEL[edition], exact: true });
const radioOf = (labId: string) => (labId === LAB_2025 ? "2025" : labId === LAB_API ? "api" : labId === LAB_LLM ? "llm" : labId === LAB_CICD ? "cicd" : "2021");
/** The real catalog, so the API grouping's counts follow its lists as lessons arrive. */
const CATALOG = await loadCatalog(new URL("../../content", import.meta.url).pathname, { collector: "127.0.0.1:8091" });
const API_LISTED = new Set(CATALOG.filter((c) => c.labId === LAB_API).flatMap((c) => c.shown.map((v) => v.meta.id)));
const HOMES = CATALOG.flatMap((c) => c.variants.map((v) => v.meta.id));

/** Every checkbox id appears exactly once in the document, one per lesson of the index. */
async function onePickEach(page: Page): Promise<void> {
  const counts = await page.evaluate(() => {
    const ids = [...document.querySelectorAll<HTMLInputElement>("input[data-agenda-pick]")].map((b) => b.id);
    const index = document.querySelectorAll("[data-lesson-index] > li").length;
    return { ids: ids.length, unique: new Set(ids).size, index };
  });
  expect(counts.unique).toBe(counts.ids);
  expect(counts.ids).toBe(counts.index);
}

test("Group lessons by 2025 edition moves each lesson's one checkbox, keeps the ticks and the talk, and is remembered", async ({ page }) => {
  await fresh(page);
  await expect(page.locator("[data-agenda-grouping-choice]")).toBeVisible();
  await expect(editionRadio(page, "2021")).toBeChecked();
  await expect(grouping(page, LAB_2021)).toBeVisible();
  await expect(grouping(page, LAB_2025)).toBeHidden();
  await buildTalk(page);
  const before = await shown(page);

  await editionRadio(page, "2025").check();
  await expect(grouping(page, LAB_2025)).toBeVisible();
  await expect(grouping(page, LAB_2021)).toBeHidden();
  const a01 = grouping(page, LAB_2025).locator('fieldset[data-agenda-category="A01-2025"]');
  await expect(a01.locator("legend .agenda-cat-id")).toHaveText("A01:2025");
  await expect(a01.locator("input[data-agenda-pick]")).toHaveCount(21);
  await expect(a01.locator("#pick-ssrf-link-preview")).toBeVisible();
  await onePickEach(page);
  await expect(pick(page, "path-traversal")).toBeChecked();
  await expect(pick(page, "sqli-auth-bypass")).toBeChecked();
  expect(await shown(page)).toEqual(before);
  // A box ticked in this grouping is the same box in the other one.
  await page.locator("#pick-ssrf-link-preview").check();
  await expect(rows(page)).toHaveCount(4);

  await page.reload();
  await expect(editionRadio(page, "2025")).toBeChecked();
  await expect(grouping(page, LAB_2025)).toBeVisible();
  await expect(grouping(page, LAB_2025).locator("#pick-ssrf-link-preview")).toBeChecked();
  await onePickEach(page);

  await editionRadio(page, "2021").check();
  await expect(grouping(page, LAB_2021)).toBeVisible();
  await expect(grouping(page, LAB_2021).locator('fieldset[data-agenda-category="A10"] #pick-ssrf-link-preview')).toBeChecked();
  await onePickEach(page);
  expect(await page.evaluate(() => localStorage.getItem("owasptop10.agenda-grouping"))).toBe(LAB_2021);
});

// A value stored before the toggle held lab ids ("2025") and today's lab id both open the 2025 grouping; anything
// else opens the 2021 one.
for (const [stored, labId] of [["2025", LAB_2025], [LAB_2025, LAB_2025], [LAB_API, LAB_API], [LAB_LLM, LAB_LLM], [LAB_CICD, LAB_CICD], ["2021", LAB_2021], ["garbage", LAB_2021], ["__proto__", LAB_2021]] as const) {
  test(`a stored grouping of "${stored}" opens the ${labId} grouping`, async ({ page }) => {
    await fresh(page);
    await page.evaluate((v) => localStorage.setItem("owasptop10.agenda-grouping", v), stored);
    await page.reload();
    await expect(grouping(page, labId)).toBeVisible();
    await expect(editionRadio(page, radioOf(labId))).toBeChecked();
    for (const other of LAB_IDS.filter((l) => l !== labId)) await expect(grouping(page, other)).toBeHidden();
    await onePickEach(page);
    if (labId === LAB_2025) await expect(grouping(page, LAB_2025).locator('fieldset[data-agenda-category="A01-2025"] input[data-agenda-pick]')).toHaveCount(21);
  });
}

test("Group lessons by API Security 2023 puts each lesson under its API category or Not in this lab, keeps the ticks and the talk, and is remembered", async ({ page }) => {
  await fresh(page);
  await buildTalk(page);
  const before = await shown(page);
  await editionRadio(page, "api").check();
  const api = grouping(page, LAB_API);
  await expect(api).toBeVisible();
  for (const other of [LAB_2021, LAB_2025, LAB_LLM, LAB_CICD]) await expect(grouping(page, other)).toBeHidden();
  expect(API_LISTED.size).toBeGreaterThanOrEqual(29);
  await expect(api.locator('fieldset[data-agenda-category^="API"] input[data-agenda-pick]')).toHaveCount(API_LISTED.size);
  const none = api.locator('fieldset[data-agenda-category="none"]');
  await expect(none.locator("legend")).toContainText("Not in this lab");
  await expect(none.locator("input[data-agenda-pick]")).toHaveCount(HOMES.length - API_LISTED.size);
  const api1 = api.locator('fieldset[data-agenda-category="API1-2023"]');
  await expect(api1.locator("legend .agenda-cat-id")).toHaveText("API1:2023");
  await expect(api1.locator("#pick-idor-invoice-id")).toBeChecked();
  await expect(none.locator("#pick-path-traversal")).toBeChecked();
  await onePickEach(page);
  expect(await shown(page)).toEqual(before);

  await page.reload();
  await expect(editionRadio(page, "api")).toBeChecked();
  await expect(grouping(page, LAB_API)).toBeVisible();
  await expect(grouping(page, LAB_API).locator('fieldset[data-agenda-category="API1-2023"] #pick-idor-invoice-id')).toBeChecked();
  await onePickEach(page);
  expect(await page.evaluate(() => localStorage.getItem("owasptop10.agenda-grouping"))).toBe(LAB_API);
});

const LLM_LISTED = new Set(CATALOG.filter((c) => c.labId === LAB_LLM).flatMap((c) => c.shown.map((v) => v.meta.id)));

test("Group lessons by LLM Top 10 2025 lists its own five lessons, and every other lab shows them under Not in this lab", async ({ page }) => {
  await fresh(page);
  await buildTalk(page);
  const before = await shown(page);
  expect([...LLM_LISTED].sort()).toEqual(["chat-reply-xss", "rag-hr-leak", "review-summary-injection", "support-agent-refund", "system-prompt-secret"]);
  // The other four groupings: the LLM lab's lessons are in none of their categories, so each is under Not in this lab.
  for (const [edition, labId] of [["2021", LAB_2021], ["2025", LAB_2025], ["api", LAB_API], ["cicd", LAB_CICD]] as const) {
    await editionRadio(page, edition).check();
    const none = grouping(page, labId).locator('fieldset[data-agenda-category="none"]');
    for (const id of LLM_LISTED) await expect(none.locator(`#pick-${id}`)).toHaveCount(1);
  }
  await editionRadio(page, "llm").check();
  const llm = grouping(page, LAB_LLM);
  await expect(llm).toBeVisible();
  for (const other of [LAB_2021, LAB_2025, LAB_API, LAB_CICD]) await expect(grouping(page, other)).toBeHidden();
  await expect(llm.locator('fieldset[data-agenda-category^="LLM"] input[data-agenda-pick]')).toHaveCount(LLM_LISTED.size);
  const none = llm.locator('fieldset[data-agenda-category="none"]');
  await expect(none.locator("legend")).toContainText("Not in this lab");
  await expect(none.locator("input[data-agenda-pick]")).toHaveCount(HOMES.length - LLM_LISTED.size);
  const llm01 = llm.locator('fieldset[data-agenda-category="LLM01-2025"]');
  await expect(llm01.locator("legend .agenda-cat-id")).toHaveText("LLM01:2025");
  await expect(llm01.locator("#pick-review-summary-injection")).toBeVisible();
  await expect(none.locator("#pick-path-traversal")).toBeChecked();
  await onePickEach(page);
  expect(await shown(page)).toEqual(before);
});

const CICD_LISTED = new Set(CATALOG.filter((c) => c.labId === LAB_CICD).flatMap((c) => c.shown.map((v) => v.meta.id)));

test("Group lessons by CI/CD Top 10 lists its cross-listed lessons under their CICD-SEC category, and every other lesson under Not in this lab", async ({ page }) => {
  await fresh(page);
  await buildTalk(page);
  const before = await shown(page);
  expect(CICD_LISTED.size).toBeGreaterThanOrEqual(3);
  await editionRadio(page, "cicd").check();
  const cicd = grouping(page, LAB_CICD);
  await expect(cicd).toBeVisible();
  for (const other of [LAB_2021, LAB_2025, LAB_API, LAB_LLM]) await expect(grouping(page, other)).toBeHidden();
  await expect(cicd.locator('fieldset[data-agenda-category^="CICD-SEC-"] input[data-agenda-pick]')).toHaveCount(CICD_LISTED.size);
  for (const [category, id] of [["CICD-SEC-3", "dependency-confusion"], ["CICD-SEC-6", "exposed-git"], ["CICD-SEC-9", "unsigned-update"]] as const) {
    const fs = cicd.locator(`fieldset[data-agenda-category="${category}"]`);
    await expect(fs.locator("legend .agenda-cat-id")).toHaveText(category);
    await expect(fs.locator(`#pick-${id}`)).toBeVisible();
  }
  const none = cicd.locator('fieldset[data-agenda-category="none"]');
  await expect(none.locator("legend")).toContainText("Not in this lab");
  await expect(none.locator("input[data-agenda-pick]")).toHaveCount(HOMES.length - CICD_LISTED.size);
  await expect(none.locator("#pick-path-traversal")).toBeChecked();
  await onePickEach(page);
  expect(await shown(page)).toEqual(before);
  await page.reload();
  await expect(editionRadio(page, "cicd")).toBeChecked();
  await expect(grouping(page, LAB_CICD)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("owasptop10.agenda-grouping"))).toBe(LAB_CICD);
});

test("a lesson ticked under Not in this lab stays ticked across a toggle, and the talk doesn't change", async ({ page }) => {
  await fresh(page);
  const none = grouping(page, LAB_2021).locator('fieldset[data-agenda-category="none"]');
  await expect(none.locator("legend")).toContainText("Not in this lab");
  const box = none.locator("#pick-fail-open-authorization");
  await box.check();
  await expect(rows(page)).toHaveCount(1);
  const before = await shown(page);
  await editionRadio(page, "2025").check();
  await expect(grouping(page, LAB_2025).locator("#pick-fail-open-authorization")).toBeChecked();
  await onePickEach(page);
  await editionRadio(page, "2021").check();
  await expect(none.locator("#pick-fail-open-authorization")).toBeChecked();
  await onePickEach(page);
  expect(await shown(page)).toEqual(before);
});

test("with localStorage throwing, the 2021 grouping shows and the toggle still regroups", async ({ page }) => {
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
  await expect(editionRadio(page, "2021")).toBeChecked();
  await expect(grouping(page, LAB_2021)).toBeVisible();
  await editionRadio(page, "2025").check();
  await expect(grouping(page, LAB_2025)).toBeVisible();
  await expect(grouping(page, LAB_2025).locator('fieldset[data-agenda-category="A01-2025"] input[data-agenda-pick]')).toHaveCount(21);
  await onePickEach(page);
  await editionRadio(page, "2021").check();
  await expect(grouping(page, LAB_2021)).toBeVisible();
  await onePickEach(page);
  expect(errors).toEqual([]);
});

test("a talk row shows the lesson's place with its other labs' categories; the exported file is the same before and after a toggle", async ({ page }) => {
  await fresh(page);
  await page.locator("#pick-ssrf-link-preview").check();
  await pick(page, "path-traversal").check();
  await expect(rows(page).first().locator(".agenda-item-meta")).toHaveText("A10 Server-Side Request Forgery · A01:2025 · API7:2023");
  await page.getByLabel("Talk name").fill(NAME);
  const exported = async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("button[data-agenda-export]").click()]);
    return readFile(await download.path(), "utf8");
  };
  const before = await exported();
  await editionRadio(page, "2025").check();
  await expect(grouping(page, LAB_2025)).toBeVisible();
  expect(await exported()).toBe(before);
  expect(before).toBe(agendaFile(await shown(page)));
  expect(JSON.parse(before).version).toBe(1);
});
