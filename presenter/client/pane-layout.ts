// Show both panes, or only the Victim or only the Attacker: the one left takes the whole height.
// The choice is the viewer's and is remembered per browser (localStorage, inside try/catch).
//
// "Victim only" disconnects the terminal frame instead of just hiding it: a hidden ttyd page would
// stay attached as a near-zero client of the shared tmux window for nothing (the largest client sets
// the window's size, attacker/tmux.conf). Showing the pane again reconnects (same shell).
// "Attacker only" keeps the Victim pane's head, so the mode switch stays in view.
//
// The guided stage borrows the same layouts to show one view at a time (stageLayout): while it owns
// the panel nothing is remembered, and Send or Open in Victim don't widen it to both; when it lets go,
// the viewer's own layout comes back.

export const LAYOUTS = ["both", "victim", "attacker"] as const;
export type Layout = (typeof LAYOUTS)[number];
export type StageLayout = "victim" | "attacker" | "fix" | "summary" | "chapter" | "breach" | null;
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

/** The layout to show: the stage's view while it owns the panel, else the viewer's remembered one. */
export function layoutFor(stage: "victim" | "attacker" | null, remembered: Layout): Layout {
  return stage ?? remembered;
}

let store: KeyValueStore | null = null;
/** True while the guided stage owns the panel's layout. */
let staged = false;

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

/**
 * The guided stage's view ("victim", "attacker", or "fix" or "summary" for neither), shown without remembering it; null gives the
 * panel back: the viewer's remembered layout is applied again and the stage no longer owns it.
 *
 * On the stage both panes stay laid out at the view's size, one over the other (CSS), and the one
 * not shown is inert (and visibility: hidden). So the terminal stays connected from slide to slide:
 * no reconnect, no resize of the shared tmux window, no redrawn prompt, and its output stays.
 */
export function stageLayout(view: StageLayout): void {
  staged = view !== null;
  const panel = document.querySelector<HTMLElement>(".victim-panel");
  if (!panel) return;
  const victim = panel.querySelector<HTMLElement>(".pane-victim");
  const attacker = panel.querySelector<HTMLElement>(".pane-attacker");
  if (view === null) {
    victim?.removeAttribute("inert");
    attacker?.removeAttribute("inert");
    apply(panel, readLayout(store));
    return;
  }
  // The fix slide shows neither pane: both stay laid out as the last view had them (the terminal keeps
  // its size), inert, and the CSS hides the panel while the stage's view is "fix", "summary" (the recap) or a chain's
  // "chapter" or "breach" slide.
  if (view === "victim" || view === "attacker") panel.dataset["layout"] = layoutFor(view, readLayout(store));
  victim?.toggleAttribute("inert", view !== "victim");
  attacker?.toggleAttribute("inert", view !== "attacker");
  // Connected once (the viewer may have had "Victim only"), then left alone.
  const term = panel.querySelector<HTMLIFrameElement>("iframe[data-terminal][data-src]");
  const src = term?.dataset["src"];
  if (term && src && term.getAttribute("src") === "about:blank") term.src = src;
}

/** Send typed something into the terminal: make sure the Attacker pane is in view. */
export function revealAttacker(): void {
  if (staged) return;
  const panel = document.querySelector<HTMLElement>(".victim-panel");
  if (panel?.dataset["layout"] === "victim") setLayout("both");
}

/** Open in Victim loaded a link: make sure the Victim pane is in view. */
export function revealVictim(): void {
  if (staged) return;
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
    if (isLayout(layout) && !staged) setLayout(layout);
  });
}
