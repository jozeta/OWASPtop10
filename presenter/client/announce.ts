// One polite live region for short confirmations ("Copied", "Sent …") that only change a button label.

let region: HTMLElement | null = null;

export function announce(text: string): void {
  if (region === null) {
    region = document.createElement("p");
    region.className = "lg-sr-only";
    region.setAttribute("role", "status");
    document.body.append(region);
  }
  // Clearing first makes a repeated message ("Copied" twice) be read again.
  region.textContent = "";
  const r = region;
  setTimeout(() => {
    r.textContent = text;
  }, 30);
}

/** Shows `text` on a button for a while, then puts its own label back. */
export function flashLabel(button: HTMLButtonElement, text: string, ms = 2200): void {
  const original = button.dataset["label"] ?? button.textContent ?? "";
  button.dataset["label"] = original;
  button.textContent = text;
  button.dataset["flash"] = "";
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
