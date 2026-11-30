// "Open in Victim" for attacker-web figures: loads one of the attacker's pages (the collector's CSRF
// decoys and phishing look-alike, `<collector>/<csrf|phish>/<page>/<mode>`, or its out-of-band
// callbacks of the mode, `<collector>/loot/oob/<mode>`) into the Victim frame, as if the victim had
// followed a link to the attacker's site (or, for loot/oob, as the attacker's own browser). The text
// comes from the lesson and was checked by the parser; the built URL is checked again here: it must
// stay on the collector's origin and name an attacker page, never the Loot page or the log.
import { isAttackerWeb } from "../shared/attacker-web.ts";
import { announce, flashLabel } from "./announce.ts";
import { revealVictim } from "./pane-layout.ts";

/** `<attackerOrigin>/<text>/<mode>`, or null when the text, the mode or the origin isn't what it should be. */
export function attackerPageUrl(text: string, attackerOrigin: string, mode: string): string | null {
  if (!isAttackerWeb(text) || !/^[a-z]{1,20}$/.test(mode)) return null;
  let origin: string;
  try {
    origin = new URL(attackerOrigin).origin;
  } catch {
    return null;
  }
  if (origin !== attackerOrigin) return null;
  const href = `${attackerOrigin}/${text}/${mode}`;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  return url.origin === attackerOrigin && url.href === href ? href : null;
}

function victimFrame(): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
}

function pageText(fig: HTMLElement): string {
  return (fig.querySelector("code")?.textContent ?? "").replace(/\n+$/, "");
}

/** The URL an attacker-web figure opens in the current mode; null without a frame or for text that isn't an attacker page. */
export function figureAttackerUrl(fig: HTMLElement): string | null {
  const attackerOrigin = victimFrame()?.dataset["attackerOrigin"];
  const mode = document.querySelector<HTMLElement>(".victim-panel[data-current-mode]")?.dataset["currentMode"];
  if (!attackerOrigin || !mode) return null;
  return attackerPageUrl(pageText(fig), attackerOrigin, mode);
}

/** A refusal: the button (if any) shows it for a moment, and the caller gets the same sentence. */
function refused(button: HTMLButtonElement | null, why: string): string {
  if (button) flashLabel(button, why, 4000, "fail");
  return why;
}

/**
 * Open in Victim for an attacker-web figure. True when the attacker's page was loaded into the Victim
 * frame, else why not; the button (when there is one: the guided stage passes none) says so too.
 */
export function openAttackerFigure(fig: HTMLElement, button: HTMLButtonElement | null, opts: { moveFocus?: boolean } = {}): true | string {
  const frame = victimFrame();
  if (!frame) return refused(button, "Not opened: the Victim pane isn't running");
  const url = figureAttackerUrl(fig);
  if (url === null) return refused(button, "Not opened: that isn't one of the attacker's pages");
  revealVictim();
  frame.src = url;
  // As victim-link.ts: focus goes to the pane's heading, so the next Tab reaches its controls.
  const heading = opts.moveFocus === false ? null : document.getElementById("victim-title");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
  announce("Opened the attacker's page in the Victim pane");
  return true;
}

export function initAttackerPage(): void {
  document.addEventListener("click", (e) => {
    const button = (e.target as Element | null)?.closest<HTMLButtonElement>("button[data-open-attacker]");
    const fig = button?.closest<HTMLElement>("figure.cmd[data-where='attacker-web']");
    if (button && fig) openAttackerFigure(fig, button);
  });
}
