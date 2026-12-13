// The presenter channel (R12), seen from a second page of the same browser that listens on the channel as the
// presenter window does: a lesson page posts its state (never lesson text), and a `command` for its own page id
// runs the stage's own Next, Back or Reset and replay; anything else changes nothing.
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";

const LESSON = "/v/path-traversal?step=2";
const PAGE_FORM = /^[A-Za-z0-9-]{16,64}$/;

interface Posted {
  type: string;
  page?: string;
  visible?: boolean;
  lesson?: string;
  step?: number;
  mode?: string;
  stage?: { index: number; total: number; part: string; status: string; busy: boolean } | null;
  at?: number;
}

/** A page of the presenter's own origin (the home page: no lesson) that keeps every message on the channel. */
async function listener(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto("/");
  await page.evaluate(() => {
    const w = window as unknown as { posted: unknown[]; channel: BroadcastChannel };
    w.posted = [];
    w.channel = new BroadcastChannel("owasptop10.presenter");
    w.channel.addEventListener("message", (e) => w.posted.push(e.data));
  });
  return page;
}

const posted = (l: Page) => l.evaluate(() => (window as unknown as { posted: Posted[] }).posted);
const states = async (l: Page) => (await posted(l)).filter((m) => m.type === "state");
const send = (l: Page, message: unknown) => l.evaluate((m) => (window as unknown as { channel: BroadcastChannel }).channel.postMessage(m), message);

/** The page id of the newest state that `match` accepts, once there is one. */
async function pageIdOf(l: Page, match: (m: Posted) => boolean, except: readonly string[] = []): Promise<string> {
  let id = "";
  await expect
    .poll(async () => {
      const found = (await states(l)).filter((m) => match(m) && !except.includes(m.page ?? "")).at(-1);
      id = found?.page ?? "";
      return id;
    })
    .toMatch(PAGE_FORM);
  return id;
}

async function openStage(page: Page, path = LESSON): Promise<void> {
  await page.goto(path);
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
}

const count = (page: Page) => page.locator("[data-guide-count]");
const next = (page: Page) => page.locator("button[data-guide-next]");
const stepState = (page: Page, n: number) => page.locator("li[data-guide-step] [data-guide-state]").nth(n);
const command = (to: string, name: "next" | "back" | "replay") => ({ v: 1, type: "command", to, command: name });
/** Long enough for a command that was going to act to have shown it. */
const settle = (page: Page) => page.waitForTimeout(1000);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
});

test("opening the stage posts a state at its intro; the page posts no lesson text and the home page nothing", async ({ page, context }) => {
  const l = await listener(context);
  await openStage(page);
  const id = await pageIdOf(l, (m) => m.lesson === "path-traversal" && m.stage?.part === "intro");
  const intro = (await states(l)).filter((m) => m.page === id && m.stage?.part === "intro").at(-1)!;
  expect(intro).toEqual({ v: 1, type: "state", page: id, visible: true, lesson: "path-traversal", step: 2, mode: "vulnerable", stage: { index: -1, total: 5, part: "intro", status: "none", busy: false }, at: intro.at });
  // Before the stage opened, the same page posted its closed state.
  expect((await states(l)).some((m) => m.page === id && m.stage === null)).toBe(true);
  // Only lesson pages post; the listener's own page (no lesson) never does.
  expect((await posted(l)).every((m) => m.type === "state" && m.page === id)).toBe(true);
  // A hello is answered with a state.
  const before = (await states(l)).length;
  await send(l, { v: 1, type: "hello" });
  await expect.poll(async () => (await states(l)).length).toBeGreaterThan(before);
});

test("next runs step 1 as the Next button does, a second next while it runs does nothing, back moves back, replay asks to reset", async ({ page, context }) => {
  test.setTimeout(120_000);
  const l = await listener(context);
  await openStage(page);
  const id = await pageIdOf(l, (m) => m.lesson === "path-traversal" && m.stage?.part === "intro");
  await expect(count(page)).toHaveText("Step 0 / 5");

  await send(l, command(id, "next"));
  await expect(count(page)).toHaveText("Step 1 / 5");
  await expect(next(page)).toHaveAttribute("aria-disabled", "true");
  // Next while the step runs: nothing (Next's own aria-disabled).
  await send(l, command(id, "next"));
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
  await expect(stepState(page, 0)).toHaveAttribute("data-status", "done");
  await settle(page);
  await expect(count(page)).toHaveText("Step 1 / 5");
  await expect(stepState(page, 1)).toHaveAttribute("data-status", "todo");
  // The states followed: running, then done.
  const run = (await states(l)).filter((m) => m.page === id && m.stage?.index === 0);
  expect(run.some((m) => m.stage?.status === "running" && m.stage.busy)).toBe(true);
  expect(run.at(-1)?.stage).toEqual({ index: 0, total: 5, part: "attack", status: "done", busy: false });

  await send(l, command(id, "back"));
  await expect(count(page)).toHaveText("Step 0 / 5");
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await send(l, command(id, "next"));
  await expect(count(page)).toHaveText("Step 1 / 5");

  // Replay opens Reset's confirmation on the lesson page; nothing resets until it is confirmed there.
  await send(l, command(id, "replay"));
  await expect(page.locator("[data-reset-confirm]")).toBeVisible();
  await page.locator("[data-reset-cancel]").click();
  await expect(page.locator("[data-reset-confirm]")).toBeHidden();
  await expect(count(page)).toHaveText("Step 1 / 5");
});

test("a command for another page, with an extra key, or with the stage closed changes nothing", async ({ page, context }) => {
  const l = await listener(context);
  await openStage(page);
  const id = await pageIdOf(l, (m) => m.lesson === "path-traversal" && m.stage?.part === "intro");
  await send(l, command("page-00000000-0000-4000-8000-000000000000", "next"));
  await send(l, { ...command(id, "next"), extra: true });
  await send(l, { ...command(id, "next"), v: 2 });
  await settle(page);
  await expect(count(page)).toHaveText("Step 0 / 5");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true");

  // The stage closed: a command for this page does nothing, and the page says its stage is closed.
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await expect.poll(async () => (await states(l)).filter((m) => m.page === id).at(-1)?.stage).toBeNull();
  await send(l, command(id, "next"));
  await settle(page);
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("html")).not.toHaveAttribute("data-stage", "");
});

test("two tabs: only the followed page acts", async ({ page, context }) => {
  test.setTimeout(120_000);
  const l = await listener(context);
  await openStage(page);
  const first = await pageIdOf(l, (m) => m.lesson === "path-traversal" && m.stage?.part === "intro");
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 800 });
  await openStage(other);
  const second = await pageIdOf(l, (m) => m.lesson === "path-traversal" && m.stage?.part === "intro", [first]);
  expect(second).not.toBe(first);

  await send(l, command(second, "next"));
  await expect(count(other)).toHaveText("Step 1 / 5");
  await expect(next(other)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
  await expect(count(page)).toHaveText("Step 0 / 5");
  await expect(stepState(page, 0)).toHaveAttribute("data-status", "todo");

  // A page that closes says so at once (F15): its last state is not visible.
  await other.close({ runBeforeUnload: true });
  await expect.poll(async () => (await states(l)).filter((m) => m.page === second).at(-1)?.visible).toBe(false);
});
