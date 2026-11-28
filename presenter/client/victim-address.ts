// The Victim pane's address bar. The frame is cross-origin, so the page can't read where it went;
// Nordvik pages say so themselves (targets/shop/src/public/frame.js): they post a
// `nordvik:location` message when they load, and again when this page asks with `nordvik:where`.
// The message is untrusted: it must come from the victim frame, from the target's origin, and name
// an address in the frame's current mode (so a late report from before a mode switch can't win).
// It is shown with textContent only.

export const MAX_ADDRESS = 2048;
/** How long a loaded page has to report its address before the bar shows only the host. */
const REPORT_MS = 800;
/** The same before the first load event, which may already have happened or still be coming. */
const INITIAL_REPORT_MS = 4000;

/** `<origin>/v/<variant>/<mode>/` of a victim URL, or null if the URL isn't one on that origin. */
export function modePrefix(src: string, origin: string): string | null {
  if (!src.startsWith(`${origin}/`)) return null;
  const m = /^\/v\/[^/]+\/[^/]+\//.exec(src.slice(origin.length));
  return m ? origin + m[0] : null;
}

/** The address a message names, or null if it is anything but a valid location under `prefix`. */
export function acceptLocation(data: unknown, prefix: string): string | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, href } = data as { type?: unknown; href?: unknown };
  if (type !== "nordvik:location" || typeof href !== "string") return null;
  if (href.length > MAX_ADDRESS || !href.startsWith(prefix)) return null;
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(href)) return null;
  return href;
}

export function initVictimAddress(): void {
  const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
  const bar = document.querySelector<HTMLElement>("[data-victim-address]");
  const origin = frame?.dataset["origin"];
  if (!frame || !bar || !origin) return;

  let reported = false;
  let timer = 0;
  // A new src (the mode switch, a reset) shows the page being loaded until it reports in.
  const showSrc = () => {
    bar.textContent = frame.src;
  };
  new MutationObserver(showSrc).observe(frame, { attributes: true, attributeFilter: ["src"] });

  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || e.origin !== origin) return;
    const prefix = modePrefix(frame.src, origin);
    const href = prefix ? acceptLocation(e.data, prefix) : null;
    if (!href) return;
    bar.textContent = href;
    reported = true;
  });

  // Ask after every load: the page's own report may have come before this listener existed. A page
  // that never answers (an error page from the gateway) leaves only the host, not a stale address.
  const ask = () => frame.contentWindow?.postMessage({ type: "nordvik:where" }, origin);
  frame.addEventListener("load", () => {
    reported = false;
    ask();
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!reported) bar.textContent = `${origin}/…`;
    }, REPORT_MS);
  });
  // The frame may already have loaded (and reported) before this listener existed, so ask now. If
  // nothing answers within a longer wait (a gateway error page that loaded early), show only the
  // host; a slow first load starts its own timer on "load" and replaces this one.
  ask();
  timer = window.setTimeout(() => {
    if (!reported) bar.textContent = `${origin}/…`;
  }, INITIAL_REPORT_MS);
}
