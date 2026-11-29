// The Attacker pane: loads the terminal frame from data-src once the "load" listener is in place,
// shows "Connecting to the attacker terminal…" until the frame has loaded, and keeps keyboard focus
// on the page unless the presenter chose the terminal.
//
// The terminal (xterm in ttyd, another origin) focuses itself when its connection opens and then
// keeps every key, Tab and Escape included. So:
//  - the frame is out of the tab order (tabindex="-1");
//  - focus that lands in the frame without the presenter choosing it (the self-focus on load) goes
//    back to the page, so ← → and the letter shortcuts keep working on every step;
//  - a click into the terminal is the presenter's choice. The page can't see clicks inside another
//    origin's frame, but it sees the pointer over the frame and its own window losing focus;
//  - "Go to the terminal" (button[data-terminal-focus]) reconnects the frame, so the terminal
//    focuses its own input again; iframe.focus() alone only reaches the frame's <body>, where keys
//    do nothing. The shell is the same tmux session, so nothing typed or sent is lost.

let frame: HTMLIFrameElement | null = null;
let loading: HTMLElement | null = null;
// True once the presenter chose the terminal: the button, or a click into the frame.
let chosen = false;
let pointerOnFrame = false;
const SELF_FOCUS_WATCH_MS = 5000;

// The page's control that last had focus before the frame took it: the guided stage reconnects the
// terminal on every attacker step, and its self-focus must not move the presenter off Next or the menu.
let lastOnPage: HTMLElement | null = null;

/** Takes focus back from the frame to the page, unless the presenter chose the terminal. */
function keepFocusOnPage(): void {
  if (!frame || chosen || document.activeElement !== frame) return;
  frame.blur();
  const back = lastOnPage && lastOnPage.isConnected && lastOnPage.checkVisibility() ? lastOnPage : null;
  if (back && (document.activeElement === frame || document.activeElement === document.body)) back.focus({ preventScroll: true });
  else if (document.activeElement === frame) document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
}

/** "Go to the terminal": reconnects the frame so the terminal takes keyboard focus. False when the page has none. */
export function focusTerminal(): boolean {
  if (!frame) return false;
  const src = frame.dataset["src"];
  chosen = true;
  if (src) {
    if (loading) loading.hidden = false;
    frame.src = src; // setting src again reloads the frame
  }
  frame.focus();
  return true;
}

export function initTerminalFrame(): void {
  const f = document.querySelector<HTMLIFrameElement>("iframe[data-terminal][data-src]");
  const src = f?.dataset["src"];
  if (!f || !src) return;
  frame = f;
  loading = document.querySelector<HTMLElement>("[data-terminal-loading]");
  document.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLElement && e.target !== f && e.target !== document.body) lastOnPage = e.target;
  });
  // The terminal focuses itself a moment after "load" (when its connection opens). That only blurs
  // this window when the window had focus, so for a few seconds after each load the page also checks.
  let watch = 0;
  f.addEventListener("load", () => {
    if (loading) loading.hidden = true;
    keepFocusOnPage();
    clearInterval(watch);
    const until = Date.now() + SELF_FOCUS_WATCH_MS;
    watch = window.setInterval(() => {
      if (!pointerOnFrame) keepFocusOnPage();
      if (Date.now() > until) clearInterval(watch);
    }, 200);
  });
  f.addEventListener("mouseover", () => {
    pointerOnFrame = true;
  });
  f.addEventListener("mouseout", () => {
    pointerOnFrame = false;
  });
  // Focus moving into the frame blurs this window: a click in the terminal (the pointer is on it;
  // the frame is out of the tab order, so keys can't get there), or its self-focus. Not
  // navigator.userActivation: it can still be active right after a navigation, and Chromium sets it
  // for a click inside another origin's frame too late to tell.
  window.addEventListener("blur", () => {
    setTimeout(() => {
      if (document.activeElement !== frame) return;
      if (pointerOnFrame) chosen = true;
      else keepFocusOnPage();
    }, 0);
  });
  // Back on the page: the next self-focus of the terminal is taken back again. The focus event can
  // arrive after "Go to the terminal" has already moved focus on into the frame; that keeps the choice.
  window.addEventListener("focus", () => {
    if (document.activeElement !== frame) chosen = false;
  });
  document.querySelector<HTMLButtonElement>("button[data-terminal-focus]")?.addEventListener("click", () => focusTerminal());
  // "Victim only" keeps the terminal disconnected (pane-layout.ts connects it when it is shown).
  f.src = f.closest<HTMLElement>(".victim-panel")?.dataset["layout"] === "victim" ? "about:blank" : src;
}
