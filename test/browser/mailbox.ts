// D1: a victim-mail fence opens a customer's Fjordpost mailbox in the Victim pane. No lesson has one
// yet (the A07 rewrite adds them), so the walk puts one figure, as render.ts writes it, on a portal
// lesson's Demo step and drives it with the presenter's own buttons. Shared by the Chromium and
// Firefox projects.
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS, compose } from "../stack/helpers.ts";
import { MAILBOXES } from "../../mail/src/mailboxes.ts";

const ADDRESS = "lars.holm@nordvik.example";
const LESSON = "/v/predictable-reset-token?step=2";

/** The portal's reset-link mail, word for word (predictable-reset-token's reset-link.ts), with a 32-hex token. */
const RESET_LINK = `http://127.0.0.1:8082/v/predictable-reset-token/vulnerable/reset/choose?token=${"0123456789abcdef".repeat(2)}`;
const RESET_TEXT = `Someone asked to reset the password of lars.holm. To choose a new one, open ${RESET_LINK} within 15 minutes. If it was not you, ignore this email.`;

/** Posts one message from inside the portal's container (10.68.0.12, the only allowed sender). */
async function portalMails(subject: string, text = "Your sign-in code is 123456. It is valid for 10 minutes."): Promise<void> {
  const body = JSON.stringify({ from: "no-reply@nordvik.example", to: ADDRESS, subject, text });
  const r = await compose(
    "exec", "-T", "portal", "node", "-e",
    `fetch("http://10.68.0.15:8025/api/messages",{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(body)},signal:AbortSignal.timeout(5000)}).then(r=>process.exit(r.status===202?0:1),()=>process.exit(1))`,
  );
  expect(r.code, r.stdout + r.stderr).toBe(0);
}

/** The figure render.ts writes for "```victim-mail\n<address>\n```", appended to the Demo step. */
async function addMailFigure(page: Page, address: string): Promise<void> {
  await page.locator("article[data-deck]").evaluate((deck, text) => {
    const fig = document.createElement("figure");
    fig.className = "cmd";
    fig.dataset["where"] = "victim-mail";
    fig.setAttribute("aria-label", "Command for the mailbox");
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = text;
    pre.append(code);
    const caption = document.createElement("figcaption");
    const copy = document.createElement("button");
    copy.type = "button";
    copy.setAttribute("data-copy", "");
    copy.textContent = "Copy";
    const open = document.createElement("button");
    open.type = "button";
    open.setAttribute("data-open-victim", "");
    open.setAttribute("data-test-mail", "");
    open.textContent = "Open in Victim";
    caption.append(copy, " ", open);
    fig.append(pre, caption);
    (deck.querySelector(".deck-step, section") ?? deck).append(fig);
  }, address);
}

/**
 * Opens the mailbox from a victim-mail figure, signs in in the frame, and checks the inbox shows the
 * portal's ten newest messages, the address bar follows, and each page fits the pane.
 */
export async function openMailboxInVictim(page: Page, size: { width: number; height: number }): Promise<void> {
  // Nine older messages, then the newest: the reset link, the one a lesson needs to see.
  const subjects = Array.from({ length: 10 }, (_, i) => (i === 9 ? `Reset your Nordvik password ${crypto.randomUUID().slice(0, 8)}` : `Your Nordvik sign-in code ${i + 1} ${crypto.randomUUID().slice(0, 8)}`));
  for (const [i, s] of subjects.entries()) await portalMails(s, i === 9 ? RESET_TEXT : undefined);
  await page.setViewportSize(size);
  await page.goto(LESSON);
  await page.evaluate(() => window.scrollTo(0, document.querySelector(".victim-panel")!.getBoundingClientRect().top + window.scrollY - 16));
  await addMailFigure(page, ADDRESS);
  const frame = page.frameLocator("iframe[data-victim]");
  const bar = page.locator("[data-victim-address]");
  const overflow = () => frame.locator("html").evaluate((el) => el.scrollHeight - el.clientHeight);

  await page.locator("button[data-test-mail]").click();
  await expect(bar).toHaveText(`${ORIGINS.mail}/login?address=${encodeURIComponent(ADDRESS)}`);
  await expect(frame.locator("h1")).toHaveText("Sign in to your mailbox");
  await expect(frame.locator("input[name=address]")).toHaveValue(ADDRESS);
  expect(await overflow(), "the sign-in fits the pane").toBeLessThanOrEqual(0);

  // The lesson's victim fence: the mailbox password, typed into the frame.
  await frame.locator("input[name=secret]").fill(MAILBOXES[ADDRESS]!);
  await frame.getByRole("button", { name: "Sign in" }).click();
  await expect(bar).toHaveText(`${ORIGINS.mail}/`);
  await expect(frame.locator("h1")).toHaveText("Inbox");
  await expect(frame.locator(".who")).toContainText(ADDRESS);
  // The newest ten, newest first.
  await expect(frame.locator(".messages h2")).toHaveText([...subjects].reverse());
  expect(await overflow(), "the inbox with ten messages fits the pane").toBeLessThanOrEqual(0);
  // The newest message's reset link is on screen as the inbox opens: inside the frame and inside the
  // list's visible box, with no scrolling of the list either.
  const link = frame.locator(".messages li").first().locator(`a[href="${RESET_LINK}"]`);
  await expect(link).toBeVisible();
  const seen = await link.evaluate((a) => {
    const r = a.getBoundingClientRect();
    const list = a.closest(".messages")!;
    const l = list.getBoundingClientRect();
    return { list: list.scrollTop, inFrame: r.top >= 0 && r.bottom <= document.documentElement.clientHeight, inList: r.top >= l.top && r.bottom <= l.bottom };
  });
  expect(seen, "the newest reset link is visible without scrolling").toEqual({ list: 0, inFrame: true, inList: true });

  // A second Open in Victim, still signed in: the sign-in form again (C3), so the next step can type the
  // password on a second run without a Reset; signing in again lands on the inbox.
  const sessionCookie = async () => (await page.context().cookies(ORIGINS.mail)).find((c) => c.name === "nordvik_mail_session")?.value;
  const firstSession = await sessionCookie();
  expect(firstSession, "signed in, with a session cookie").toBeDefined();
  await page.locator("button[data-test-mail]").click();
  await expect(frame.locator("h1")).toHaveText("Sign in to your mailbox");
  await expect(bar).toHaveText(`${ORIGINS.mail}/login?address=${encodeURIComponent(ADDRESS)}`);
  await expect(frame.locator("input[name=address]")).toHaveValue(ADDRESS);
  // Showing the form did not end the session: the cookie is still the one the first sign-in set.
  expect(await sessionCookie()).toBe(firstSession);
  await frame.locator("input[name=secret]").fill(MAILBOXES[ADDRESS]!);
  await frame.getByRole("button", { name: "Sign in" }).click();
  await expect(frame.locator("h1")).toHaveText("Inbox");
  await expect(bar).toHaveText(`${ORIGINS.mail}/`);
  expect(await sessionCookie(), "signing in again issued a new session").not.toBe(firstSession);
  await frame.getByRole("button", { name: "Sign out" }).click();
  await expect(frame.locator("h1")).toHaveText("Sign in to your mailbox");
  await expect(bar).toHaveText(`${ORIGINS.mail}/login`);
}
