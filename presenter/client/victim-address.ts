// The Victim pane's address bar. The frame is cross-origin, so the page can't read where it went;
// Nordvik pages say so themselves with a `nordvik:location` message (targets/*/public/frame.js).
// The message is untrusted: it must come from the victim frame, from the target's origin, and name
// an address on that origin. It is shown with textContent only.

export const MAX_ADDRESS = 2048;

/** The address a message names, or null if the message is anything but a valid Nordvik location. */
export function acceptLocation(data: unknown, origin: string): string | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, href } = data as { type?: unknown; href?: unknown };
  if (type !== "nordvik:location" || typeof href !== "string") return null;
  if (href.length > MAX_ADDRESS || !href.startsWith(`${origin}/`)) return null;
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(href)) return null;
  return href;
}

export function initVictimAddress(): void {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  const bar = document.querySelector<HTMLElement>("[data-victim-address]");
  const origin = frame?.dataset["origin"];
  if (!frame || !bar || !origin) return;

  // A new src (the mode switch, a reset) shows the page being loaded until it reports in.
  const showSrc = () => {
    bar.textContent = frame.src;
  };
  new MutationObserver(showSrc).observe(frame, { attributes: true, attributeFilter: ["src"] });

  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || e.origin !== origin) return;
    const href = acceptLocation(e.data, origin);
    if (href) bar.textContent = href;
  });
}
