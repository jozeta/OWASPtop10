// The Attacker pane: loads the terminal frame from data-src once the "load" listener is in place,
// and shows "Connecting to the attacker terminal…" until the frame has loaded.

export function initTerminalFrame(): void {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-terminal][data-src]");
  const src = frame?.dataset["src"];
  if (!frame || !src) return;
  const loading = document.querySelector<HTMLElement>("[data-terminal-loading]");
  frame.addEventListener("load", () => {
    if (loading) loading.hidden = true;
  });
  frame.src = src;
}
