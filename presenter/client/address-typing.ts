// The guided stage types a link into the Victim pane's address bar before it opens, as a person would.
// A visual only: the bar stays display-only (textContent, never an input), and the navigation is still
// Open in Victim's own (victim-link.ts, attacker-page.ts), which then shows the frame's real address.
// Outside the guided stage nothing here runs.

/** The part shown at once (the origin) and the part typed (path, query and hash); null for a non-http(s) URL or nothing to type. */
export function splitAddress(url: string): { origin: string; rest: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const rest = `${u.pathname}${u.search}${u.hash}`;
  return rest === "" ? null : { origin: u.origin, rest };
}

/** Waits `ms`; false when `signal` aborts first (or already has). */
function pause(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve(ok);
    };
    const stop = () => done(false);
    const timer = setTimeout(() => done(true), ms);
    signal.addEventListener("abort", stop);
  });
}

/**
 * Shows `origin` in the bar, then types `rest` one code point per delay with a caret (the row's
 * `is-typing`), and waits `beforeEnterMs`. True when it got there; false when `signal` aborted, and
 * then the bar shows the address it had before.
 */
export async function typeAddress(o: { origin: string; rest: string; delays: number[]; beforeEnterMs: number; signal: AbortSignal }): Promise<boolean> {
  const bar = document.querySelector<HTMLElement>("[data-victim-address]");
  const row = document.querySelector<HTMLElement>(".victim-address");
  if (!bar || o.signal.aborted) return false;
  const before = bar.textContent ?? "";
  const chars = Array.from(o.rest);
  const end = (ok: boolean): boolean => {
    row?.classList.remove("is-typing");
    if (!ok) bar.textContent = before;
    return ok;
  };
  row?.classList.add("is-typing");
  bar.textContent = o.origin;
  let typed = 0;
  while (typed < chars.length) {
    const ms = o.delays[typed] ?? 0;
    if (ms > 0 && !(await pause(ms, o.signal))) return end(false);
    if (o.signal.aborted) return end(false);
    typed += 1;
    // Keys with no wait between them land together.
    while (typed < chars.length && (o.delays[typed] ?? 0) === 0) typed += 1;
    // The whole text each time: a late report from the page can't leave half an address behind.
    bar.textContent = o.origin + chars.slice(0, typed).join("");
  }
  if (o.beforeEnterMs > 0 && !(await pause(o.beforeEnterMs, o.signal))) return end(false);
  return end(!o.signal.aborted);
}
