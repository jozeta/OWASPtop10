// Show both panes, or only the Victim or only the Attacker: the one left takes the whole height.
// The choice is the viewer's and is remembered per browser (localStorage, inside try/catch).
// A hidden pane keeps running (the terminal stays connected), it is only out of view.

export const LAYOUTS = ["both", "victim", "attacker"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const LAYOUT_KEY = "owasptop10.layout";

interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const isLayout = (v: unknown): v is Layout => typeof v === "string" && (LAYOUTS as readonly string[]).includes(v);

export function readLayout(storage: KeyValueStore | null): Layout {
  try {
    const v = storage?.getItem(LAYOUT_KEY);
    return isLayout(v) ? v : "both";
  } catch {
    return "both";
  }
}

export function writeLayout(storage: KeyValueStore | null, layout: Layout): void {
  try {
    storage?.setItem(LAYOUT_KEY, layout);
  } catch {
    // storage blocked: the layout just isn't remembered
  }
}

function apply(panel: HTMLElement, layout: Layout): void {
  panel.dataset["layout"] = layout;
  for (const b of panel.querySelectorAll<HTMLButtonElement>("button[data-layout]")) {
    b.setAttribute("aria-pressed", String(b.dataset["layout"] === layout));
  }
}

export function initPaneLayout(storage: KeyValueStore | null): void {
  const panel = document.querySelector<HTMLElement>(".victim-panel");
  if (!panel) return;
  apply(panel, readLayout(storage));
  panel.querySelector("[data-pane-layout]")?.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button[data-layout]");
    const layout = b?.dataset["layout"];
    if (!isLayout(layout)) return;
    apply(panel, layout);
    writeLayout(storage, layout);
  });
}
