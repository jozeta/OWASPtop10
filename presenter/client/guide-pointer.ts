// The guided presentation's pointer: a decorative, aria-hidden arrow over the page that travels to
// the control a step uses, then "clicks" it (a ring) or "types" (a shimmer on its bubble). It never
// takes input (pointer-events: none) and never decides anything: the step's action runs on its own.
// Under prefers-reduced-motion it jumps (the CSS has no transition) and shows no ring or shimmer.

const TRAVEL_MS = 600;
const CLICK_MS = 300;

function pointer(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-guide-pointer]");
}

export function showPointer(): void {
  const p = pointer();
  if (p) p.hidden = false;
}

export function hidePointer(): void {
  const p = pointer();
  if (!p) return;
  p.hidden = true;
  p.classList.remove("is-click", "is-typing");
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export interface PointOptions {
  reducedMotion: boolean;
  /** How long the "type" gesture lasts. */
  typingMs?: number;
  /** Travel time; the replay uses a shorter one. */
  travelMs?: number;
  bubble?: string;
}

/** Moves the pointer to the centre of `rect` and plays the gesture. Resolves when it has arrived (and clicked). */
export async function pointTo(rect: { x: number; y: number; width: number; height: number }, gesture: "move" | "click" | "type", opts: PointOptions): Promise<void> {
  const p = pointer();
  if (!p) return;
  showPointer();
  const travel = opts.reducedMotion ? 0 : (opts.travelMs ?? TRAVEL_MS);
  const x = Math.round(rect.x + rect.width / 2);
  const y = Math.round(rect.y + rect.height / 2);
  p.style.setProperty("--guide-travel", `${travel}ms`);
  p.style.setProperty("transform", `translate(${x}px, ${y}px)`);
  const bubble = p.querySelector<HTMLElement>(".guide-pointer-bubble");
  if (bubble) bubble.textContent = opts.bubble ?? "";
  p.classList.remove("is-click", "is-typing");
  if (travel > 0) await wait(travel);
  if (gesture === "click") {
    if (!opts.reducedMotion) {
      p.classList.add("is-click");
      await wait(CLICK_MS);
      p.classList.remove("is-click");
    }
  } else if (gesture === "type") {
    if (!opts.reducedMotion) p.classList.add("is-typing");
    // The typing itself runs alongside; the shimmer ends when the caller moves on or after typingMs.
    const ms = opts.typingMs ?? 0;
    if (ms > 0) window.setTimeout(() => p.classList.remove("is-typing"), ms);
  }
}
