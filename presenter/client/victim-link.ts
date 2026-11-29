// "Open in Victim" for victim-link figures: loads a crafted link (relative to the current mode's base,
// `<origin>/v/<variant>/<mode>/`) into the Victim frame. The link comes from the lesson, but the
// built URL is checked anyway: it must stay on the frame's origin and under that base. An attacker
// page the link names (the open-redirect lesson's `next`) follows the current mode too (followMode).
// A victim-mail figure opens the same way: its text is a mailbox address, and the URL is that
// mailbox's sign-in on Fjordpost Mail's origin (the frame's data-mail-origin).
import { isMailboxAddress } from "../../packages/trace/src/mailboxes.ts";
import { followMode } from "../shared/attacker-web.ts";
import { announce, flashLabel } from "./announce.ts";
import { revealVictim } from "./pane-layout.ts";

/** The absolute URL of a victim-link, or null when it would leave `<origin>/v/<variant>/<mode>/`. */
export function victimLinkUrl(text: string, origin: string, variant: string, mode: string): string | null {
  const base = `${origin}/v/${variant}/${mode}/`;
  // The URL parser strips edge whitespace and control characters, which would hide a "//host" start.
  if (text !== text.trim() || [...text].some((ch) => ch.charCodeAt(0) < 0x20)) return null;
  let url: URL;
  try {
    url = new URL(text, base);
  } catch {
    return null;
  }
  if (url.origin !== origin || !url.href.startsWith(base)) return null;
  return url.href;
}

/** `<mailOrigin>/login?address=<address>`, or null unless the text is one of the mailbox addresses and the origin is a plain origin. */
export function mailboxUrl(text: string, mailOrigin: string): string | null {
  if (!isMailboxAddress(text)) return null;
  let origin: string;
  try {
    origin = new URL(mailOrigin).origin;
  } catch {
    return null;
  }
  if (origin !== mailOrigin) return null;
  return `${mailOrigin}/login?address=${encodeURIComponent(text)}`;
}

function victimFrame(): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
}

function linkText(fig: HTMLElement): string {
  return (fig.querySelector("code")?.textContent ?? "").replace(/\n+$/, "");
}

/** The collector's host (`127.0.0.1:8091`) from its origin, or "" without a valid one. */
export function hostOf(origin: string | undefined): string {
  try {
    return origin ? new URL(origin).host : "";
  } catch {
    return "";
  }
}

/** The URL a victim-link figure opens in the current mode (a victim-mail figure: its mailbox); null without a frame or for a link that leaves the base. */
export function figureLinkUrl(fig: HTMLElement): string | null {
  const frame = victimFrame();
  const { origin, variant, attackerOrigin, mailOrigin } = frame?.dataset ?? {};
  if (fig.dataset["where"] === "victim-mail") return mailOrigin ? mailboxUrl(linkText(fig), mailOrigin) : null;
  const mode = document.querySelector<HTMLElement>(".victim-panel[data-current-mode]")?.dataset["currentMode"];
  if (!origin || !variant || !mode) return null;
  return victimLinkUrl(followMode(linkText(fig), hostOf(attackerOrigin), mode), origin, variant, mode);
}

/** A refusal: the button (if any) shows it for a moment, and the caller gets the same sentence. */
function refused(button: HTMLButtonElement | null, why: string): string {
  if (button) flashLabel(button, why, 4000, "fail");
  return why;
}

/**
 * Open in Victim for a victim-link or victim-mail figure. True when the link was loaded into the Victim
 * frame, else why not; the button (when there is one: the guided stage passes none) says so too.
 */
export function openLinkFigure(fig: HTMLElement, button: HTMLButtonElement | null, opts: { moveFocus?: boolean } = {}): true | string {
  const frame = victimFrame();
  if (!frame) return refused(button, "Not opened: the Victim pane isn't running");
  const url = figureLinkUrl(fig);
  if (url === null) return refused(button, fig.dataset["where"] === "victim-mail" ? "Not opened: that isn't one of the mailboxes" : "Not opened: that link leaves the lesson's pages");
  revealVictim();
  frame.src = url;
  // The frame is cross-origin, so focus goes to its heading: the next Tab reaches the pane's controls,
  // and a screen reader hears where the page went.
  const heading = opts.moveFocus === false ? null : document.getElementById("victim-title");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
  announce("Opened in the Victim pane");
  return true;
}

export function initVictimLink(): void {
  document.addEventListener("click", (e) => {
    const button = (e.target as Element | null)?.closest<HTMLButtonElement>("button[data-open-victim]");
    const fig = button?.closest<HTMLElement>("figure.cmd[data-where='victim-link'], figure.cmd[data-where='victim-mail']");
    if (button && fig) openLinkFigure(fig, button);
  });
}
