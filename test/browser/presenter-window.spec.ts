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

// Every extra page (the window, a second tab) closes before the context does: a popup left to the context's teardown
// can trip Playwright's Firefox driver ("Assertion error") in the next test.
test.afterEach(async ({ page, context }) => {
  for (const p of context.pages()) if (p !== page) await p.close();
});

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

// ---- the presenter window itself (Task 7): it follows the stage, sends its commands, keeps the clock -------------

const NOTE_WHAT = "Ask the room who has written";
const NOTE_1 = "Keep it boring on purpose.";
const NOTE_2 = "Count the four climbs out loud";
const pwPanel = (w: Page, id: string) => w.locator(`[data-pw-panel="${id}"]`);
const pwButton = (w: Page, name: "next" | "back" | "replay") => w.locator(`button[data-pw-${name}]`);
const connection = (w: Page) => w.locator("[data-pw-connection]");

/** More → Presenter window on the open stage: the popup, caught as it opens. */
async function openWindowFromStage(page: Page, context: BrowserContext): Promise<Page> {
  await page.locator("button[data-stage-menu]").click();
  const popup = context.waitForEvent("page");
  await page.locator("button[data-guide-presenter-window]").click();
  const w = await popup;
  await w.waitForLoadState();
  return w;
}

/** The stage's step `n` (0-based) caption, as the lesson page renders it. */
const stageCaption = async (page: Page, n: number) => (await page.locator("li[data-guide-step] .guide-caption").nth(n).textContent()) ?? "";

test("the window opens from More, follows the stage step by step, and its Next and Back drive the stage", async ({ page, context }) => {
  test.setTimeout(180_000);
  await openStage(page);
  const w = await openWindowFromStage(page, context);
  expect(new URL(w.url()).pathname + new URL(w.url()).search).toBe("/presenter-window?lesson=path-traversal");
  await expect(connection(w)).toHaveText("Connected to the lesson page");
  await expect(pwPanel(w, "intro")).toBeVisible();
  await expect(pwPanel(w, "intro")).toContainText(NOTE_WHAT);
  await expect(w.locator("[data-pw-panel]:visible")).toHaveCount(1);
  await expect(w.locator("[data-pw-count]")).toHaveText("Step 0 / 5");

  // Next on the stage: the window shows step 1 with its caption, why, notes and the next step's caption.
  const first = await stageCaption(page, 0);
  const second = await stageCaption(page, 1);
  await next(page).click();
  const a0 = pwPanel(w, "attack-0");
  await expect(a0).toBeVisible();
  await expect(a0.locator(".pw-caption")).toHaveText(first);
  await expect(a0.locator(".pw-why code").first()).toHaveText("?doc=");
  await expect(a0.locator(".pw-notes")).toContainText(NOTE_1);
  await expect(a0.locator(".pw-next-line")).toHaveText(`Next: ${second}`);
  await expect(w.locator("[data-pw-live]")).toHaveText(`Step 1 of 5. ${first}`);
  // While the step runs the window's controls are off; then on.
  await expect(stepState(page, 0)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  await expect(pwButton(w, "next")).not.toHaveAttribute("aria-disabled", "true");

  // The window's Next runs step 2 on the stage.
  await pwButton(w, "next").click();
  await expect(count(page)).toHaveText("Step 2 / 5");
  await expect(pwPanel(w, "attack-1")).toContainText(NOTE_2);
  await expect(stepState(page, 1)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  await expect(pwButton(w, "back")).not.toHaveAttribute("aria-disabled", "true");
  // Its Back shows step 1 there; ← in the window is Back too.
  await pwButton(w, "back").click();
  await expect(count(page)).toHaveText("Step 1 / 5");
  await expect(pwPanel(w, "attack-0")).toBeVisible();
  await w.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText("Step 0 / 5");
  await expect(pwPanel(w, "intro")).toBeVisible();

  // N in the window moves nothing (F2): the window stays on its page.
  await w.keyboard.press("n");
  await settle(page);
  expect(new URL(w.url()).search).toBe("?lesson=path-traversal");

  // Esc on the stage: closed, so the window shows the Demo page and its controls are off.
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(pwPanel(w, "page-2")).toBeVisible();
  await expect(pwPanel(w, "page-2")).toContainText("The stage is closed. Press G on the lesson to open it.");
  for (const b of ["next", "back", "replay"] as const) await expect(pwButton(w, b)).toHaveAttribute("aria-disabled", "true");
  // Playwright won't click an aria-disabled button; a dispatched click shows it sends nothing.
  await pwButton(w, "next").dispatchEvent("click");
  await settle(page);
  await expect(page.locator("#guide")).toBeHidden();
});

test("N on the stage moves the talk to the next lesson, and the window reloads onto it", async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.evaluate(() =>
    localStorage.setItem("owasptop10.agenda", JSON.stringify({ v: 1, name: "Monday talk", items: [{ id: "path-traversal", modes: ["vulnerable", "fixed"] }, { id: "csrf-get", modes: ["vulnerable", "naive", "fixed"] }], active: true })),
  );
  await openStage(page);
  const w = await openWindowFromStage(page, context);
  await expect(w.locator("[data-pw-position]")).toHaveText("Lesson 1 of 2 · Monday talk");
  await expect(pwPanel(w, "summary").locator("[data-pw-next-lesson]")).toHaveText("A GET link that changes where your invoices go");
  await page.keyboard.press("n");
  await page.waitForURL(/\/v\/csrf-get\?step=2/);
  await w.waitForURL(/\/presenter-window\?lesson=csrf-get&follow=[A-Za-z0-9-]{16,64}$/, { timeout: 10_000 });
  await expect(w.locator("h1")).toHaveText("A GET link that changes where your invoices go");
  await expect(w.locator("header.pw-head p.pw-place")).toHaveText("A01 Broken Access Control · A01:2025");
  await expect(connection(w)).toHaveText("Connected to the lesson page");
  await expect(pwPanel(w, "intro")).toBeVisible();
  await expect(w.locator("[data-pw-position]")).toHaveText("Lesson 2 of 2 · Monday talk");
  await expect(pwPanel(w, "summary").locator("[data-pw-next-lesson]")).toHaveText("End of the talk");
  await page.evaluate(() => localStorage.removeItem("owasptop10.agenda"));
});

// Both cases use the What step, which has no frames: on the Demo the terminal frame can take a key while it loads,
// and Playwright's Firefox driver fails an internal assertion ("Assertion error") when a page with cross-origin frames
// navigates away (the existing mailbox case in firefox.spec.ts meets it too). The window has no opener either way.
const WHAT = "/v/path-traversal?step=1";

test("W on a lesson page opens the window on that lesson", async ({ page, context }) => {
  await page.goto(WHAT);
  const popup = context.waitForEvent("page");
  await page.keyboard.press("w");
  const w = await popup;
  await w.waitForURL(/\/presenter-window\?lesson=path-traversal$/);
  await expect(connection(w)).toHaveText("Connected to the lesson page");
  await expect(pwPanel(w, "page-1")).toBeVisible();
  // The followed lesson's place: its home category, then its 2025 one.
  await expect(w.locator("header.pw-head p.pw-place")).toHaveText("A01 Broken Access Control · A01:2025");
  // The window has no opener reference.
  expect(await w.evaluate(() => window.opener)).toBeNull();
  // W again brings back the same window: never a second one.
  await page.bringToFront();
  await page.keyboard.press("w");
  await page.waitForTimeout(1500);
  expect(context.pages().filter((p) => p.url().includes("/presenter-window")).length).toBe(1);
});

test("reload reconnects: a page that leaves is Not connected, the reloaded page connects again on the same panel", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto(WHAT);
  const w = await context.newPage();
  await w.goto("/presenter-window?lesson=path-traversal");
  await expect(connection(w)).toHaveText("Connected to the lesson page");
  await expect(pwPanel(w, "page-1")).toBeVisible();
  await page.goto("/about");
  await expect(connection(w)).toHaveText("Not connected", { timeout: 7_000 });
  for (const b of ["next", "back", "replay"] as const) await expect(pwButton(w, b)).toHaveAttribute("aria-disabled", "true");
  await page.goto(WHAT);
  await expect(connection(w)).toHaveText("Connected to the lesson page");
  await expect(pwPanel(w, "page-1")).toBeVisible();
  await page.reload();
  await expect(connection(w)).toHaveText("Connected to the lesson page");
  await expect(pwPanel(w, "page-1")).toBeVisible();
  // Another step of the lesson: the window follows the page.
  await page.goto("/v/path-traversal?step=5");
  await expect(pwPanel(w, "page-5")).toBeVisible();
  await expect(w.locator("[data-pw-count]")).toHaveText("Lesson page: Recap");
});

test("the clock ticks, and Restart the clock starts both again", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("owasptop10.talk-clock", JSON.stringify({ talk: Date.now() - 3_725_000, lesson: Date.now() - 125_000, lessonId: "path-traversal" })));
  await page.goto("/presenter-window?lesson=path-traversal");
  await expect(page.locator("[data-pw-talk]")).toHaveText(/^1:02:0\d$/);
  await expect(page.locator("[data-pw-lesson-time]")).toHaveText(/^2:0\d$/);
  const before = (await page.locator("[data-pw-lesson-time]").textContent()) ?? "";
  await expect(page.locator("[data-pw-lesson-time]")).not.toHaveText(before, { timeout: 3_000 });
  await page.locator("button[data-pw-restart]").click();
  await expect(page.locator("[data-pw-lesson-time]")).toHaveText(/^0:0\d$/);
  await expect(page.locator("[data-pw-talk]")).toHaveText(/^0:0\d$/);
});

test("no notes reach the lesson page or its frames; the window has them", async ({ page }) => {
  test.setTimeout(90_000);
  await openStage(page);
  const texts = [NOTE_WHAT, NOTE_1, NOTE_2, "Land one idea", "Close on the extension check"];
  const html = await page.content();
  for (const t of texts) expect(html).not.toContain(t);
  for (const f of page.frames()) {
    const body = await f.content().catch(() => "");
    for (const t of texts) expect(body).not.toContain(t);
  }
  const w = await page.context().newPage();
  await w.goto("/presenter-window?lesson=path-traversal");
  const windowHtml = await w.content();
  for (const t of texts) expect(windowHtml).toContain(t);
});

test("inline code in the window reads at the size of its text, in the why and in the notes", async ({ page }) => {
  await page.goto("/presenter-window?lesson=sqli-auth-bypass");
  const sizes = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".pw-why code, .pw-notes code")].map((c) => ({
      text: c.textContent,
      ratio: parseFloat(getComputedStyle(c).fontSize) / parseFloat(getComputedStyle(c.parentElement!).fontSize),
    })),
  );
  expect(sizes.length).toBeGreaterThan(0);
  for (const s of sizes) expect(s.ratio, s.text ?? "").toBeGreaterThanOrEqual(0.85);
});

test("the window fits 375 and 1280 without sideways scroll, with 44 px controls; reduced motion has no fade", async ({ page, context }) => {
  const lesson = await context.newPage();
  await lesson.goto(LESSON);
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/presenter-window?lesson=path-traversal");
    await expect(pwPanel(page, "page-2")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    // No nav on the bare window, so the brand keeps its name at every width (the phone rule is for the nav's pages).
    expect((await page.locator(".brand-name").boundingBox())?.width ?? 0, `the brand's name at ${width}`).toBeGreaterThan(40);
    for (const sel of ["button[data-pw-next]", "button[data-pw-back]", "button[data-pw-replay]", "button[data-pw-restart]"]) {
      const box = await page.locator(sel).boundingBox();
      expect(box?.height ?? 0, `${sel} at ${width}`).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0, `${sel} at ${width}`).toBeGreaterThanOrEqual(44);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    }
  }
  // At 375 the clock comes first, then Now, then the controls.
  await page.setViewportSize({ width: 375, height: 800 });
  const y = async (sel: string) => (await page.locator(sel).boundingBox())?.y ?? 0;
  expect(await y(".pw-clock")).toBeLessThan(await y('[data-pw-panel="page-2"]'));
  expect(await y('[data-pw-panel="page-2"]')).toBeLessThan(await y(".pw-controls"));
  const fade = () => pwPanel(page, "page-2").evaluate((el) => getComputedStyle(el).animationName);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await fade()).toBe("pw-in");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await fade()).toBe("none");
});

test("the window's Next button is drawn as a plain .btn: no rule of the panel's Next line reaches it", async ({ page }) => {
  await page.goto("/presenter-window?lesson=path-traversal");
  const looks = await page.evaluate(() => {
    const keys = ["color", "backgroundColor", "borderTopColor", "borderTopStyle", "maxWidth", "paddingTop", "fontWeight"] as const;
    const style = (el: Element) => {
      const s = getComputedStyle(el);
      return Object.fromEntries(keys.map((k) => [k, s[k]]));
    };
    const plain = document.createElement("button");
    plain.type = "button";
    plain.className = "btn";
    plain.textContent = "Next";
    // In the same column, so the same inherited values apply.
    document.querySelector(".pw-controls")!.append(plain);
    const next = document.querySelector("button[data-pw-next]")!;
    const out = { next: style(next), plain: style(plain) };
    plain.remove();
    return out;
  });
  expect(looks.next).toEqual(looks.plain);
});

test("the Agenda page's Presenter window opens the waiting window, which follows the first lesson page", async ({ page, context }) => {
  await page.goto("/agenda");
  const popup = context.waitForEvent("page");
  await page.getByRole("link", { name: "Presenter window" }).click();
  const w = await popup;
  await expect(w.locator("[data-pw-waiting]")).toContainText("Waiting for a lesson page…");
  expect(new URL(w.url()).pathname).toBe("/presenter-window");
  const lesson = await context.newPage();
  await lesson.goto(LESSON);
  await w.waitForURL(/\/presenter-window\?lesson=path-traversal&follow=[A-Za-z0-9-]{16,64}$/, { timeout: 10_000 });
  await expect(pwPanel(w, "page-2")).toBeVisible();
});

test("the window is never in projector mode, and P there changes nothing", async ({ context }) => {
  const w = await context.newPage();
  await w.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await w.goto("/presenter-window?lesson=path-traversal");
  await expect(w.locator("html")).not.toHaveAttribute("data-projector");
  await w.locator("main").focus();
  await w.keyboard.press("p");
  await w.waitForTimeout(300);
  await expect(w.locator("html")).not.toHaveAttribute("data-projector");
  expect(await w.evaluate(() => localStorage.getItem("owasptop10.projector"))).toBe("1");
});

test("on the stage's intro the window's Back and Reset and replay are off; after a step, replay says to confirm on the lesson page", async ({ page, context }) => {
  test.setTimeout(120_000);
  await openStage(page);
  const w = await openWindowFromStage(page, context);
  await expect(pwPanel(w, "intro")).toBeVisible();
  await expect(pwButton(w, "next")).not.toHaveAttribute("aria-disabled", "true");
  await expect(pwButton(w, "back")).toHaveAttribute("aria-disabled", "true");
  await expect(pwButton(w, "replay")).toHaveAttribute("aria-disabled", "true");
  await pwButton(w, "next").click();
  await expect(stepState(page, 0)).toHaveAttribute("data-status", "done", { timeout: 60_000 });
  await expect(pwButton(w, "replay")).not.toHaveAttribute("aria-disabled", "true");
  await pwButton(w, "replay").click();
  await expect(w.locator("[data-announce]")).toHaveText("Confirm the reset on the lesson page.");
  await expect(page.locator(".reset-confirm").first()).toBeVisible();
  await page.keyboard.press("Escape");
});

test("after its reload onto a lesson the window keeps to the page it followed, though another page is visible", async ({ page, context }) => {
  test.setTimeout(60_000);
  const l = await listener(context);
  await page.goto(LESSON);
  const followed = await pageIdOf(l, (m) => m.lesson === "path-traversal");
  const other = await context.newPage();
  await other.goto("/v/csrf-get?step=1");
  await pageIdOf(l, (m) => m.lesson === "csrf-get");
  // The window as it is right after the reload that followed `page` onto path-traversal.
  const w = await context.newPage();
  await w.addInitScript((id) => sessionStorage.setItem("owasptop10.pw-follow", id), followed);
  await w.goto("/presenter-window?lesson=path-traversal");
  await expect(pwPanel(w, "page-2")).toBeVisible();
  await w.waitForTimeout(7000);
  expect(new URL(w.url()).search).toBe("?lesson=path-traversal");
});

test("with no sessionStorage the reload's follow id in the URL holds the window to its page; a malformed one is ignored", async ({ page, context }) => {
  test.setTimeout(60_000);
  const l = await listener(context);
  await page.goto(LESSON);
  const followed = await pageIdOf(l, (m) => m.lesson === "path-traversal");
  const other = await context.newPage();
  await other.goto("/v/csrf-get?step=1");
  await pageIdOf(l, (m) => m.lesson === "csrf-get");
  const w = await context.newPage();
  await w.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", { get() { throw new Error("blocked"); } });
  });
  await w.goto(`/presenter-window?lesson=path-traversal&follow=${followed}`);
  await expect(pwPanel(w, "page-2")).toBeVisible();
  await w.waitForTimeout(7000);
  expect(new URL(w.url()).searchParams.get("lesson")).toBe("path-traversal");
  // A malformed follow is no hold: the window takes a visible page of another lesson at once.
  const v = await context.newPage();
  await v.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", { get() { throw new Error("blocked"); } });
  });
  await v.goto("/presenter-window?lesson=path-traversal&follow=%3Cb%3E");
  await v.waitForURL(/lesson=(path-traversal|csrf-get)&follow=[A-Za-z0-9-]{16,64}$|lesson=path-traversal&follow=%3Cb%3E$/);
  await expect(connection(v)).toHaveText("Connected to the lesson page", { timeout: 10_000 });
});

test("a hidden lesson page keeps posting states (hidden), so the window doesn't say Not connected", async ({ page, context }) => {
  test.setTimeout(30_000);
  const l = await listener(context);
  await page.goto(LESSON);
  const id = await pageIdOf(l, (m) => m.lesson === "path-traversal");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await states(l)).filter((m) => m.page === id && m.visible === false).length).toBeGreaterThan(0);
  const first = (await states(l)).filter((m) => m.page === id && m.visible === false).length;
  await expect.poll(async () => (await states(l)).filter((m) => m.page === id && m.visible === false).length, { timeout: 8000 }).toBeGreaterThan(first + 1);
});

test("the window says Connecting… until STALE_MS, and the status node is not rewritten on an unchanged tick", async ({ context }) => {
  const w = await context.newPage();
  await w.goto("/presenter-window?lesson=path-traversal");
  await expect(connection(w)).toHaveText("Connecting…");
  // The clock ticks every second; two ticks later it still says so ("Not connected" only after STALE_MS, 6 s).
  await w.waitForTimeout(2000);
  await expect(connection(w)).toHaveText("Connecting…");
  const rewrites = await w.evaluate(async () => {
    const el = document.querySelector("[data-pw-connection]");
    if (!el) return -1;
    let n = 0;
    const mo = new MutationObserver((list) => {
      n += list.length;
    });
    mo.observe(el, { childList: true, characterData: true, subtree: true, attributes: true });
    await new Promise((r) => setTimeout(r, 2000));
    mo.disconnect();
    return n;
  });
  expect(rewrites).toBe(0);
  await expect(connection(w)).toHaveText("Not connected", { timeout: 8000 });
});

// ---- breach chains (Task 3, P-F11): the chapter and breach panels, keyed per chain --------------------------------

const CHAIN_TALK = {
  v: 1,
  name: "From one webhook form to the cache",
  items: [
    { id: "ssrf-port-scan", modes: ["vulnerable"] },
    { id: "ssrf-link-preview", modes: ["vulnerable"] },
    { id: "ssrf-gopher-redis", modes: ["vulnerable"] },
  ],
  active: true,
};
const FAKE_PAGE = "page-0f8fad5b-d9cb-469f-a165-70867728950e";

/** The chain's talk and its marker in storage (or no marker). */
async function chainStorage(page: Page, marker: unknown = { v: 1, id: "inside-the-network" }): Promise<void> {
  await page.goto("/about");
  await page.evaluate(
    ([a, m]) => {
      localStorage.setItem("owasptop10.agenda", JSON.stringify(a));
      if (m === null) localStorage.removeItem("owasptop10.chain");
      else localStorage.setItem("owasptop10.chain", JSON.stringify(m));
    },
    [CHAIN_TALK, marker] as const,
  );
}

test("a chain's chapter: the window shows the chapter panel with its notes; its Next shows the intro and its Back the chapter again", async ({ page, context }) => {
  test.setTimeout(120_000);
  await chainStorage(page);
  await openStage(page, "/v/ssrf-link-preview?step=2&mode=vulnerable");
  await expect(page.locator('[data-guide-chapter="inside-the-network"]')).toBeVisible();
  const w = await openWindowFromStage(page, context);
  await expect(connection(w)).toHaveText("Connected to the lesson page");
  const panel = pwPanel(w, "chapter-inside-the-network");
  await expect(panel).toBeVisible();
  await expect(w.locator("[data-pw-panel]:visible")).toHaveCount(1);
  await expect(panel.locator(".pw-kicker")).toHaveText("Chapter 2 of 3 · From one webhook form to the cache");
  await expect(panel.locator(".pw-caption")).toHaveText("The console in a link preview");
  await expect(panel.locator(".pw-notes")).toContainText("The deploy token shows up again in chapter 3");
  await expect(w.locator("[data-pw-count]")).toHaveText("Chapter 2 of 3");
  await expect(w.locator("[data-pw-position]")).toHaveText("Chapter 2 of 3 · From one webhook form to the cache");
  await expect(pwButton(w, "back")).toHaveAttribute("aria-disabled", "true");
  await expect(pwButton(w, "replay")).toHaveAttribute("aria-disabled", "true");
  // The recap's next line is the next chapter.
  await expect(pwPanel(w, "summary").locator(".pw-next-line")).toHaveText("Next chapter: A webhook test that speaks Redis");
  await pwButton(w, "next").click();
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(pwPanel(w, "intro")).toBeVisible();
  await expect(w.locator("[data-pw-count]")).toHaveText("Step 0 / 6");
  await expect(pwButton(w, "back")).not.toHaveAttribute("aria-disabled", "true");
  await pwButton(w, "back").click();
  await expect(page.locator('[data-guide-chapter="inside-the-network"]')).toBeVisible();
  await expect(panel).toBeVisible();
});

test("the last chapter's window: the recap's next is The breach, and a breach state shows the breach panel; with no marker, neither", async ({ page, context }) => {
  await chainStorage(page);
  const w = await context.newPage();
  await w.goto("/presenter-window?lesson=ssrf-gopher-redis");
  await expect(pwPanel(w, "chapter-inside-the-network")).toHaveCount(1);
  await expect(pwPanel(w, "breach-inside-the-network")).toHaveCount(1);
  await expect(pwPanel(w, "summary").locator(".pw-next-line")).toHaveText("Next: The breach");
  // A page of this lesson whose stage is on the breach (total 9: seven attack steps, the fix and the recap).
  const l = await listener(context);
  const at = (index: number, part: string) => ({ v: 1, type: "state", page: FAKE_PAGE, visible: true, lesson: "ssrf-gopher-redis", step: 2, mode: "vulnerable", stage: { index, total: 9, part, status: "none", busy: false }, at: Date.now() });
  await send(l, at(9, "breach"));
  const breach = pwPanel(w, "breach-inside-the-network");
  await expect(breach).toBeVisible();
  await expect(breach.locator(".pw-kicker")).toHaveText("The breach");
  await expect(breach.locator(".pw-caption")).toHaveText("From one webhook form to the cache");
  await expect(breach.locator(".pw-next-line")).toHaveText("Next: End of the talk");
  await expect(w.locator("[data-pw-count]")).toHaveText("The breach");
  await expect(pwButton(w, "next")).toHaveAttribute("aria-disabled", "true");
  await expect(pwButton(w, "back")).not.toHaveAttribute("aria-disabled", "true");
  await expect(pwButton(w, "replay")).toHaveAttribute("aria-disabled", "true");
  await send(l, at(-2, "chapter"));
  await expect(pwPanel(w, "chapter-inside-the-network")).toBeVisible();
  await expect(w.locator("[data-pw-count]")).toHaveText("Chapter 3 of 3");
  await expect(pwButton(w, "back")).toHaveAttribute("aria-disabled", "true");

  // No marker: the talk is no chain, so a chapter state shows no chapter panel, and the recap's next is the talk's end.
  await chainStorage(page, null);
  const w2 = await context.newPage();
  await w2.goto("/presenter-window?lesson=ssrf-gopher-redis");
  await expect(pwPanel(w2, "summary").locator(".pw-next-line")).toHaveText("Next lesson: End of the talk");
  await send(l, at(-2, "chapter"));
  await expect(connection(w2)).toHaveText("Connected to the lesson page");
  await expect(w2.locator("[data-pw-panel]:visible")).toHaveCount(0);
  await expect(w2.locator("[data-pw-waiting]")).toBeVisible();
  await page.evaluate(() => {
    localStorage.removeItem("owasptop10.agenda");
    localStorage.removeItem("owasptop10.chain");
  });
});
