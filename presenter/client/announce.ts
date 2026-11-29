// One polite live region for short confirmations ("Copied", "Sent …") that only change a button label.
// The layout renders it empty at page load (p[data-announce]), because many screen readers miss a
// live region that is created only when the first message arrives.

let region: HTMLElement | null = null;

function liveRegion(): HTMLElement {
  if (region?.isConnected) return region;
  region = document.querySelector<HTMLElement>("[data-announce]");
  if (region === null) {
    // A page without the layout's region (should not happen): create one, late but working.
    region = document.createElement("p");
    region.className = "lg-sr-only";
    region.setAttribute("role", "status");
    region.dataset["announce"] = "";
    document.body.append(region);
  }
  return region;
}

export function announce(text: string): void {
  const r = liveRegion();
  // Clearing first makes a repeated message ("Copied" twice) be read again.
  r.textContent = "";
  setTimeout(() => {
    r.textContent = text;
  }, 30);
}

/** How an action went: the CSS gives "ok" a check mark and a small pop, "fail" a short shake. */
export type Outcome = "ok" | "fail" | "info";

/** Shows `text` on a button for a while, then puts its own label back. */
export function flashLabel(button: HTMLButtonElement, text: string, ms = 2200, outcome: Outcome = "ok"): void {
  const original = button.dataset["label"] ?? button.textContent ?? "";
  button.dataset["label"] = original;
  button.textContent = text;
  // Set afresh, so the outcome's animation runs again on a repeated press.
  delete button.dataset["flash"];
  void button.offsetWidth;
  button.dataset["flash"] = outcome;
  announce(text);
  const timer = Number(button.dataset["timer"] ?? "0");
  if (timer) clearTimeout(timer);
  button.dataset["timer"] = String(
    setTimeout(() => {
      button.textContent = original;
      delete button.dataset["flash"];
      delete button.dataset["timer"];
    }, ms),
  );
}
