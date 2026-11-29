// A thin bar under the Victim pane's address while the presenter loads a page into the frame (the
// mode switch, Open in Victim, an attacker page, Reset): data-loading on .pane-victim from the
// moment the frame's src is set until its "load". Navigations inside the frame (a click on a link
// of the target) can't be seen from here, so they show no bar. The bar is decoration: the page
// loads exactly as before. Under prefers-reduced-motion it is a still line instead of a moving one.

const GIVE_UP_MS = 15_000;

export function initFrameProgress(): void {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  const pane = frame?.closest<HTMLElement>(".pane-victim");
  if (!frame || !pane) return;
  let timer = 0;
  const done = (): void => {
    clearTimeout(timer);
    delete pane.dataset["loading"];
  };
  new MutationObserver(() => {
    pane.dataset["loading"] = "";
    clearTimeout(timer);
    timer = window.setTimeout(done, GIVE_UP_MS);
  }).observe(frame, { attributes: true, attributeFilter: ["src"] });
  frame.addEventListener("load", done);
}
