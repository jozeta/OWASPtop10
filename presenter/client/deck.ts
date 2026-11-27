// The five-step deck: ← and → move to the previous or next step by following the step links,
// so every step keeps its own URL (bookmarkable, and the back button works).

function stepLinks(): HTMLAnchorElement[] {
  return [...document.querySelectorAll<HTMLAnchorElement>("a[data-step]")];
}

/** Moves one step back (-1) or forward (1). False when there is no deck or no step in that direction. */
export function goStep(delta: -1 | 1): boolean {
  const links = stepLinks();
  const current = links.findIndex((a) => a.getAttribute("aria-current") === "step");
  if (current === -1) return false;
  const target = links[current + delta];
  if (!target) return false;
  location.assign(target.href);
  return true;
}
