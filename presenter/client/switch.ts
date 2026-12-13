// The Vulnerable / Naive fix / Fixed switch. Without JavaScript the links reload the page; with it,
// only the victim frame changes, and the URL (?mode=) and the step links follow.
import { victimUrl } from "../shared/urls.ts";
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import { announce } from "./announce.ts";

function isMode(v: string | undefined): v is Mode {
  return (MODES as readonly string[]).includes(v ?? "");
}

function withMode(href: string, mode: Mode): string {
  const u = new URL(href, location.href);
  u.searchParams.set("mode", mode);
  return u.pathname + u.search;
}

/** Switches the victim to `mode`. False when this page has no switch position for it. */
export function setMode(mode: Mode): boolean {
  const sw = document.querySelector<HTMLElement>("[data-switch]");
  const links = sw ? [...sw.querySelectorAll<HTMLAnchorElement>("a[data-mode]")] : [];
  const target = links.find((a) => a.dataset["mode"] === mode);
  if (!sw || !target) return false;
  if (target.getAttribute("aria-current") === "true") return true;

  for (const a of links) {
    if (a === target) a.setAttribute("aria-current", "true");
    else a.removeAttribute("aria-current");
  }
  sw.closest<HTMLElement>("[data-current-mode]")?.setAttribute("data-current-mode", mode);
  document.querySelector<HTMLElement>("section.lesson[data-lesson]")?.setAttribute("data-mode", mode);
  history.replaceState(history.state, "", withMode(location.href, mode));
  for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-step]")) a.href = withMode(a.href, mode);

  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  const { origin, variant, entry } = frame?.dataset ?? {};
  if (frame && origin && variant && entry !== undefined) {
    frame.src = victimUrl(origin, variant, mode, entry);
    frame.title = frame.title.replace(/in .* mode$/, `in ${(target.textContent ?? mode).toLowerCase()} mode`);
  }
  announce(`${target.textContent ?? mode} mode`);
  return true;
}

export function initSwitch(): void {
  document.querySelector("[data-switch]")?.addEventListener("click", (e) => {
    const me = e as MouseEvent;
    if (me.button !== 0 || me.metaKey || me.ctrlKey || me.shiftKey || me.altKey) return;
    const a = (e.target as Element | null)?.closest<HTMLAnchorElement>("a[data-mode]");
    const mode = a?.dataset["mode"];
    if (!isMode(mode)) return;
    if (setMode(mode)) e.preventDefault();
  });
}
