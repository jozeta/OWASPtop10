// The severity stars pop in one after another the first time their row comes into view. The CSS
// holds the animation (app.css, .severity[data-stars]); this only says when: "wait" until the row
// is on screen, then "in". Under prefers-reduced-motion, or without IntersectionObserver, nothing
// is set and the stars are simply there.

export function initSeverity(): void {
  const groups = [...document.querySelectorAll<HTMLElement>(".severity")];
  if (groups.length === 0 || typeof IntersectionObserver === "undefined") return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        (e.target as HTMLElement).dataset["stars"] = "in";
        io.unobserve(e.target);
      }
    },
    { threshold: 0.6 },
  );
  for (const g of groups) {
    g.dataset["stars"] = "wait";
    io.observe(g);
  }
}
