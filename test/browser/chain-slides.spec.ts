// A breach chain on the stage (Task 3): with the chain's talk and its marker, a chain lesson's stage opens on its
// chapter slide (before the intro), and the chain's last chapter has the breach slide after the recap (P-F12: → and
// Space on that recap go there). With no marker, a stale one, an edited agenda or a lesson outside the talk there is no
// chapter slide (Review Focus 1 and 2). The slides fit the stage from 1024×768 up and scroll inside the card below.
// The walks use inside-the-network, which needs no optional service (S-6).
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS } from "../stack/helpers.ts";

const NETWORK = "From one webhook form to the cache";
const TALK = {
  v: 1,
  name: NETWORK,
  items: [
    { id: "ssrf-port-scan", modes: ["vulnerable"] },
    { id: "ssrf-link-preview", modes: ["vulnerable"] },
    { id: "ssrf-gopher-redis", modes: ["vulnerable"] },
  ],
  active: true,
};
const MARKER = { v: 1, id: "inside-the-network" };
const CHAPTER_LESSONS: Record<string, string[]> = {
  "reused-password": ["sqli-union-enumeration", "md5-unsalted", "idor-invoice-id", "fail-open-authorization", "support-agent-refund"],
  "insider-to-hr": ["password-spraying", "rag-hr-leak", "brute-force-hydra", "brute-force-no-alert"],
  "inside-the-network": ["ssrf-port-scan", "ssrf-link-preview", "ssrf-gopher-redis"],
};

const guide = (page: Page) => page.locator("#guide");
const count = (page: Page) => page.locator("[data-guide-count]");
const next = (page: Page) => page.locator("button[data-guide-next]");
const backB = (page: Page) => page.locator("button[data-guide-back]");
const chapter = (page: Page, id = "inside-the-network") => page.locator(`[data-guide-chapter="${id}"]`);
const breach = (page: Page, id = "inside-the-network") => page.locator(`[data-guide-breach="${id}"]`);
const recap = (page: Page) => page.locator("[data-guide-summary]");

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
});

/** Storage as Present this chain leaves it (or as given), then the lesson's Demo with the stage open. */
async function openChain(page: Page, lesson: string, agenda: unknown = TALK, marker: unknown = MARKER): Promise<void> {
  await page.goto("/about");
  await page.evaluate(
    ([a, m]) => {
      localStorage.removeItem("owasptop10.agenda");
      localStorage.removeItem("owasptop10.chain");
      if (a !== null) localStorage.setItem("owasptop10.agenda", JSON.stringify(a));
      if (m !== null) localStorage.setItem("owasptop10.chain", JSON.stringify(m));
    },
    [agenda, marker] as const,
  );
  await page.goto(`/v/${lesson}?step=2&mode=vulnerable`);
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(guide(page)).toBeVisible();
}

/** Next, then wait until the step has finished. */
async function step(page: Page): Promise<void> {
  await next(page).click();
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 120_000 });
}

/** From the intro: every attack step (each must end done), then the fix and the recap. */
async function playToRecap(page: Page): Promise<void> {
  const n = await page.locator("li[data-guide-step]").count();
  for (let i = 0; i < n; i++) {
    await step(page);
    await expect(page.locator("li[data-guide-step]:not([hidden]) [data-guide-state]")).toHaveAttribute("data-status", "done");
  }
  await next(page).click();
  await expect(guide(page)).toHaveAttribute("data-stage-view", "fix");
  await next(page).click();
  await expect(recap(page)).toBeVisible();
}

async function resetPortal(): Promise<void> {
  const r = await fetch(`${ORIGINS.presenter}/api/reset`, { method: "POST", headers: { origin: ORIGINS.presenter, "content-type": "application/json" }, body: JSON.stringify({ scope: { kind: "service", name: "portal" } }), signal: AbortSignal.timeout(180_000) });
  expect(r.status).toBe(200);
}

test("the talk's chapter slide comes first: its region, the chapter's count, Back and replay off, the panes hidden; → the intro, ← back, Space again", async ({ page }) => {
  await openChain(page, "ssrf-link-preview");
  await expect(guide(page)).toHaveAttribute("data-stage-view", "chapter");
  await expect(chapter(page)).toBeVisible();
  await expect(chapter(page)).toHaveAttribute("role", "region");
  await expect(chapter(page)).toHaveAttribute("aria-label", "Chapter 2 of 3");
  await expect(chapter(page).locator(".stage-kicker")).toHaveText("Chapter 2 of 3");
  await expect(chapter(page).locator(".stage-chain-name")).toHaveText(NETWORK);
  await expect(chapter(page).locator(".stage-chain-title")).toHaveText("The console in a link preview");
  await expect(chapter(page).locator(".stage-chain-handoff")).toHaveText("Carries admin.nordvik.internal from chapter 1");
  await expect(page.locator("[data-guide-intro]")).toBeHidden();
  await expect(count(page)).toHaveText("Chapter 2 of 3");
  await expect(page.locator("[data-stage-agenda]")).toHaveText("Chapter 2 of 3");
  await expect(backB(page)).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("button[data-guide-replay]")).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("[data-stage-pill][aria-current]")).toHaveCount(0);
  await expect(page.locator(".stage-narration")).toHaveAttribute("inert", "");
  expect(await page.locator(".lesson-body > .victim-panel").evaluate((el) => getComputedStyle(el).visibility)).toBe("hidden");
  await expect(next(page)).toBeFocused();
  await expect(page.locator("[data-guide-live]")).toHaveText("Chapter 2 of 3. The console in a link preview. Press Next for the lesson.");
  // The notes are the presenter window's only.
  expect(await page.content()).not.toContain("The deploy token shows up again in chapter 3");

  await page.keyboard.press("ArrowRight");
  await expect(chapter(page)).toBeHidden();
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(guide(page)).toHaveAttribute("data-stage-view", "victim");
  await expect(count(page)).toHaveText("Step 0 / 6");
  await expect(backB(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.locator(".stage-narration")).not.toHaveAttribute("inert", "");
  await page.keyboard.press("ArrowLeft");
  await expect(chapter(page)).toBeVisible();
  await expect(count(page)).toHaveText("Chapter 2 of 3");
  // Focus on the layer (Tab into it), then Space: the intro, and focus goes to Next, not to the body.
  await chapter(page).focus();
  await page.keyboard.press(" ");
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(next(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(guide(page)).toBeHidden();
  await expect(chapter(page)).toBeHidden();
  // The agenda bar counts chapters, and its Next is the next chapter.
  await expect(page.locator(".agenda-bar-count")).toHaveText("Chapter 2 of 3");
  await expect(page.locator("button[data-agenda-next]")).toHaveText("Next chapter");
});

test("with reduced motion the chapter slide turns to the intro at once, with no transition", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openChain(page, "ssrf-port-scan");
  await expect(chapter(page)).toBeVisible();
  await expect(chapter(page).locator(".stage-kicker")).toHaveText("Chapter 1 of 3");
  await expect(chapter(page).locator(".stage-chain-handoff")).toHaveCount(0);
  // Measured while the layer shows (the rise's rule matches only a shown layer): none under reduced motion.
  const rise = () => chapter(page).locator(".stage-chain-inner").evaluate((el) => getComputedStyle(el).animationName);
  expect(await rise()).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await rise()).toBe("stage-rise");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await rise()).toBe("none");
  const seen = page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const o = new MutationObserver(() => {
          if (document.documentElement.hasAttribute("data-stage-transition")) resolve(true);
        });
        o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-stage-transition"] });
        window.setTimeout(() => resolve(false), 800);
      }),
  );
  await page.keyboard.press("ArrowRight");
  expect(await seen).toBe(false);
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
});

test("no chapter slide with no marker, a stale marker, an edited agenda, or a lesson outside the talk", async ({ page }) => {
  const cases: Array<[string, unknown, unknown]> = [
    ["no marker", TALK, null],
    ["another chain's marker", TALK, { v: 1, id: "insider-to-hr" }],
    ["an edited agenda", { ...TALK, items: TALK.items.slice(0, 2) }, MARKER],
    ["a reordered agenda", { ...TALK, items: [TALK.items[1], TALK.items[0], TALK.items[2]] }, MARKER],
    ["a talk not started", { ...TALK, active: false }, MARKER],
    ["a malformed marker", TALK, { v: 2, id: "inside-the-network" }],
  ];
  for (const [why, agenda, marker] of cases) {
    await openChain(page, "ssrf-link-preview", agenda, marker);
    await expect(count(page), why).toHaveText("Step 0 / 6");
    await expect(page.locator("[data-guide-intro]"), why).toBeVisible();
    await expect(page.locator("[data-guide-chapter]:not([hidden])"), why).toHaveCount(0);
    await page.keyboard.press("ArrowLeft");
    await expect(count(page), why).toHaveText("Step 0 / 6");
    await page.keyboard.press("Escape");
  }
  // A lesson that is no chapter of the talk (the marker is valid): its stage has no chain slides at all.
  await openChain(page, "path-traversal");
  await expect(count(page)).toHaveText("Step 0 / 5");
  await expect(page.locator("[data-guide-chapter], [data-guide-breach]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Another chain's chapter (insider-to-hr's first) during this chain's talk: its slides are on the page, hidden, and
  // none shows.
  await openChain(page, "password-spraying");
  await expect(page.locator('[data-guide-chapter="insider-to-hr"]')).toHaveCount(1);
  await expect(count(page)).toHaveText(/^Step 0 \/ \d+$/);
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(page.locator("[data-guide-chapter]:not([hidden]), [data-guide-breach]:not([hidden])")).toHaveCount(0);
  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText(/^Step 0 \/ \d+$/);
});

test("chapter → intro → the attack → fix → recap → Next chapter opens the next chapter on its chapter slide", async ({ page }) => {
  test.setTimeout(300_000);
  await resetPortal();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openChain(page, "ssrf-link-preview");
  await expect(chapter(page)).toBeVisible();
  await next(page).click();
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await playToRecap(page);
  // Not the last chapter: no breach; the recap's button is the next chapter, and → on the recap does nothing.
  const button = page.locator("button[data-guide-next-lesson]");
  await expect(button).toHaveText("Next chapter: A webhook test that speaks Redis");
  await page.keyboard.press("ArrowRight");
  await expect(recap(page)).toBeVisible();
  await expect(breach(page)).toHaveCount(0);
  // Chapter 3 is reset-before: the agenda resets the portal (answered here), then opens it on its chapter slide.
  await page.route("**/api/reset", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, restarted: ["portal"] }) }));
  await button.click();
  await expect(page).toHaveURL(/\/v\/ssrf-gopher-redis\?step=2&mode=vulnerable$/);
  await expect(guide(page)).toBeVisible();
  await expect(chapter(page)).toBeVisible();
  await expect(count(page)).toHaveText("Chapter 3 of 3");
  await expect(chapter(page).locator(".stage-chain-handoff")).toHaveText("Carries 6379 from chapter 1");
});

test("the last chapter: the recap's button is The breach; the breach slide lists every chapter's fix; ← the recap, → and Space; End of the talk", async ({ page }) => {
  test.setTimeout(400_000);
  await resetPortal();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openChain(page, "ssrf-gopher-redis");
  await next(page).click();
  await playToRecap(page);
  const button = page.locator("button[data-guide-next-lesson]");
  await expect(button).toHaveText("The breach");
  await expect(breach(page)).toBeHidden();
  await button.click();
  await expect(breach(page)).toBeVisible();
  await expect(guide(page)).toHaveAttribute("data-stage-view", "breach");
  await expect(recap(page)).toBeHidden();
  await expect(breach(page)).toHaveAttribute("role", "region");
  await expect(breach(page)).toHaveAttribute("aria-label", "The breach");
  await expect(breach(page).locator(".stage-chain-title")).toHaveText(NETWORK);
  await expect(breach(page).locator(".stage-breach-row")).toHaveCount(3);
  await expect(breach(page).locator(".stage-breach-fix").first()).toContainText("Send test events only to the registered integration");
  await expect(breach(page).locator(".stage-breach-close")).toHaveText("Any one of these fixes breaks the chain.");
  await expect(count(page)).toHaveText("The breach");
  await expect(page.locator("button[data-guide-replay]")).toHaveAttribute("aria-disabled", "true");
  await expect(next(page)).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("[data-guide-live]")).toHaveText(`The breach. ${NETWORK}`);
  expect(await page.locator(".lesson-body > .victim-panel").evaluate((el) => getComputedStyle(el).visibility)).toBe("hidden");
  // Nothing after the breach; Back is the recap; → and Space go to the breach again (P-F12).
  await page.keyboard.press("ArrowRight");
  await expect(breach(page)).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(recap(page)).toBeVisible();
  await expect(breach(page)).toBeHidden();
  await page.locator("body").evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(" ");
  await expect(breach(page)).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(breach(page)).toBeVisible();
  // End of the talk: the Agenda page.
  await breach(page).getByRole("button", { name: "End of the talk" }).click();
  await expect(page).toHaveURL(/\/agenda$/);
});

test("the whole chain against the real stack: Present this chain, every chapter's slide and attack, the breach, the end", async ({ page }) => {
  test.setTimeout(900_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  await page.evaluate(() => localStorage.clear());
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.goto("/chains/inside-the-network");
  // Its real resets: the portal once before chapter 1, and again before chapter 3 (ssrf-gopher-redis resets first).
  await page.getByRole("button", { name: "Present this chain" }).click();
  await expect(page).toHaveURL(/\/v\/ssrf-port-scan\?step=2&mode=vulnerable$/, { timeout: 200_000 });
  const titles = ["A webhook test that answers too much", "The console in a link preview", "The cache takes orders"];
  for (const [i, title] of titles.entries()) {
    await expect(guide(page)).toBeVisible();
    await expect(chapter(page)).toBeVisible();
    await expect(count(page)).toHaveText(`Chapter ${i + 1} of 3`);
    await expect(chapter(page).locator(".stage-chain-title")).toHaveText(title);
    await next(page).click();
    await expect(page.locator("[data-guide-intro]")).toBeVisible();
    await playToRecap(page);
    const button = page.locator("button[data-guide-next-lesson]");
    if (i < 2) {
      // The button names the next chapter's lesson; its chapter slide then names the chapter.
      await expect(button).toHaveText(/^Next chapter: /);
      await button.click();
      await expect(page).toHaveURL(i === 0 ? /\/v\/ssrf-link-preview\?step=2/ : /\/v\/ssrf-gopher-redis\?step=2/, { timeout: 200_000 });
    } else {
      await expect(button).toHaveText("The breach");
      await page.keyboard.press("ArrowRight");
    }
  }
  await expect(breach(page)).toBeVisible();
  await expect(breach(page).locator(".stage-breach-row")).toHaveCount(3);
  await breach(page).getByRole("button", { name: "End of the talk" }).click();
  await expect(page).toHaveURL(/\/agenda$/);
});

test("N on the last chapter before its end shows the breach slide, not the end of the talk; N there ends it", async ({ page }) => {
  await openChain(page, "ssrf-gopher-redis");
  await expect(chapter(page)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await page.keyboard.press("n");
  await expect(breach(page)).toBeVisible();
  await expect(count(page)).toHaveText("The breach");
  await expect(page).toHaveURL(/\/v\/ssrf-gopher-redis\?step=2&mode=vulnerable$/);
  // Nothing ran: every step is still to do.
  await expect(page.locator('li[data-guide-step] [data-guide-state][data-status="done"]')).toHaveCount(0);
  // Back skips the slides of an attack that didn't run (FW-1): nothing is done, so the intro, never a step to do.
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(recap(page)).toBeHidden();
  // On the breach slide N is End of the talk.
  await page.keyboard.press("n");
  await expect(breach(page)).toBeVisible();
  await page.keyboard.press("n");
  await expect(page).toHaveURL(/\/agenda$/);
});

for (const [w, h] of [[1024, 768], [1280, 800], [1920, 1080], [480, 800], [375, 812]] as const) {
  test(`the chain slides at ${w}×${h}: inside the card, nothing sideways${w >= 1024 ? ", no scrolling" : ", scrolling inside the layer"}`, async ({ page }) => {
    test.setTimeout(240_000);
    const problems: string[] = [];
    for (const [chain, lessons] of Object.entries(CHAPTER_LESSONS)) {
      for (const lesson of lessons) {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(`/v/${lesson}?step=2`);
        await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
        await page.getByRole("button", { name: "Guided presentation" }).click();
        await expect(guide(page)).toBeVisible();
        await page.setViewportSize({ width: w, height: h });
        for (const kind of ["chapter", "breach"] as const) {
          const r = await page.evaluate(
            async ([chain, kind]) => {
              const layer = document.querySelector<HTMLElement>(`[data-guide-${kind}="${chain}"]`);
              if (!layer) return null;
              const g = document.querySelector<HTMLElement>("#guide")!;
              layer.hidden = false;
              g.dataset["stageView"] = kind;
              await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
              const card = document.querySelector(".stage-card")!.getBoundingClientRect();
              const l = layer.getBoundingClientRect();
              const se = document.scrollingElement!;
              const fsS = 0.875 * parseFloat(getComputedStyle(document.documentElement).fontSize);
              const small = [...layer.querySelectorAll<HTMLElement>("p, li, h2, span")].filter((el) => parseFloat(getComputedStyle(el).fontSize) < fsS - 0.01).length;
              const buttons = [...layer.querySelectorAll<HTMLElement>("button")].map((b) => b.getBoundingClientRect()).filter((b) => b.width < 43.5 || b.height < 43.5).length;
              const out = {
                sideways: Math.max(se.scrollWidth - se.clientWidth, layer.scrollWidth - layer.clientWidth, g.scrollWidth - g.clientWidth),
                page: Math.max(0, se.scrollHeight - se.clientHeight),
                inCard: l.left >= card.left - 2 && l.right <= card.right + 2 && l.top >= card.top - 2 && l.bottom <= card.bottom + 2,
                tall: layer.scrollHeight - layer.clientHeight,
                scrolls: getComputedStyle(layer).overflowY === "auto",
                small,
                buttons,
              };
              layer.hidden = true;
              return out;
            },
            [chain, kind] as const,
          );
          if (r === null) continue;
          const where = `${chain} ${lesson} ${kind}`;
          if (r.sideways > 0) problems.push(`${where}: +${r.sideways}px sideways`);
          if (r.page > 0) problems.push(`${where}: the page scrolls ${r.page}px`);
          if (!r.inCard) problems.push(`${where}: leaves the card`);
          if (w >= 1024 && r.tall > 1) problems.push(`${where}: +${r.tall}px taller than the card`);
          if (!r.scrolls) problems.push(`${where}: doesn't scroll when it must`);
          if (r.small > 0) problems.push(`${where}: ${r.small} texts under --fs-s`);
          if (r.buttons > 0) problems.push(`${where}: buttons under 44 px`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
}
