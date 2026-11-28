// Show both panes, or only the Victim or only the Attacker: the one left takes the whole height.
// The choice is the viewer's and is remembered per browser (localStorage, inside try/catch).
//
// "Victim only" disconnects the terminal frame instead of just hiding it: a hidden ttyd page would
// report a near-zero size, and the shared tmux window follows the smallest client (attacker/tmux.conf),
// so every other open terminal would shrink with it. Showing the pane again reconnects (same shell).
// "Attacker only" keeps the Victim pane's head, so the mode switch stays in view.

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

let store: KeyValueStore | null = null;

function apply(panel: HTMLElement, layout: Layout): void {
  panel.dataset["layout"] = layout;
  for (const b of panel.querySelectorAll<HTMLButtonElement>("button[data-layout]")) {
    b.setAttribute("aria-pressed", String(b.dataset["layout"] === layout));
  }
  const term = panel.querySelector<HTMLIFrameElement>("iframe[data-terminal][data-src]");
  const src = term?.dataset["src"];
  if (term && src) {
    if (layout === "victim") {
      if (term.getAttribute("src") !== "about:blank") term.src = "about:blank";
    } else if (term.getAttribute("src") === "about:blank") {
      term.src = src;
    }
  }
}

function setLayout(layout: Layout): void {
  const panel = document.querySelector<HTMLElement>(".victim-panel");
  if (!panel) return;
  apply(panel, layout);
  writeLayout(store, layout);
}

/** Send typed something into the terminal: make sure the Attacker pane is in view. */
export function revealAttacker(): void {
  const panel = document.querySelector<HTMLElement>(".victim-panel");
  if (panel?.dataset["layout"] === "victim") setLayout("both");
}

/** Open in Victim loaded a link: make sure the Victim pane is in view. */
export function revealVictim(): void {
  const panel = document.querySelector<HTMLElement>(".victim-panel");
  if (panel?.dataset["layout"] === "attacker") setLayout("both");
}

export function initPaneLayout(storage: KeyValueStore | null): void {
  store = storage;
  const panel = document.querySelector<HTMLElement>(".victim-panel");
  if (!panel) return;
  apply(panel, readLayout(storage));
  panel.querySelector("[data-pane-layout]")?.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button[data-layout]");
    const layout = b?.dataset["layout"];
    if (isLayout(layout)) setLayout(layout);
  });
}
