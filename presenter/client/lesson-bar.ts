// Projector mode on a lesson page, on a window at least as wide as the side-by-side layout: the
// lesson's header (crumbs, title, CWE and cheat sheet) moves into the fixed top bar beside the brand,
// the Victim/Attacker column is fixed under the bar, and only the left column (body) scrolls. The
// CSS keys off <html data-lesson-bar="split|single">; "single" is a step without the Victim pane.
//
// The header is one DOM node that is moved, not copied, so there is one h1 and one set of links, in
// the order they are seen: brand, lesson, the site's links. Turning projector mode off, or the window
// getting narrow, puts it back above the steps.

export const BAR_MEDIA = "(min-width: 900px)";

export type BarLayout = "split" | "single" | null;

export function barLayout(s: { projector: boolean; wide: boolean; lesson: boolean; panel: boolean }): BarLayout {
  if (!s.projector || !s.wide || !s.lesson) return null;
  return s.panel ? "split" : "single";
}

let title: HTMLElement | null = null;
let home: Comment | null = null;
let media: MediaQueryList | null = null;

export function syncLessonBar(): void {
  const root = document.documentElement;
  const brand = document.querySelector<HTMLElement>(".site-header .brand");
  const layout = barLayout({
    projector: root.hasAttribute("data-projector"),
    wide: media?.matches ?? false,
    lesson: title !== null && home !== null && brand !== null,
    panel: document.querySelector(".victim-panel") !== null,
  });
  // Moving a node drops the focus inside it to <body>: remember it and put it back.
  const active = document.activeElement;
  const focused = title && active instanceof HTMLElement && title.contains(active) ? active : null;
  const heading = title?.querySelector<HTMLElement>("h1") ?? null;
  if (layout && title && brand) {
    if (title.previousElementSibling !== brand) brand.after(title);
    root.dataset["lessonBar"] = layout;
    document.body.setAttribute("data-lesson-scroll", "");
    // In the bar the title is cut short: focusing it (Tab, or a tap) shows the whole of it.
    heading?.setAttribute("tabindex", "0");
  } else {
    if (title && home && title.nextSibling !== home) home.before(title);
    delete root.dataset["lessonBar"];
    document.body.removeAttribute("data-lesson-scroll");
    heading?.removeAttribute("tabindex");
  }
  if (focused && document.activeElement !== focused && focused.isConnected) {
    if (focused === heading && !layout) document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
    else focused.focus({ preventScroll: true });
  }
}

export function initLessonBar(): void {
  title = document.querySelector<HTMLElement>("[data-lesson-title]");
  if (!title) return;
  // A marker where the header lives in the page, to put it back exactly there.
  home = document.createComment("lesson title");
  title.after(home);
  media = matchMedia(BAR_MEDIA);
  media.addEventListener("change", syncLessonBar);
  syncLessonBar();
}
