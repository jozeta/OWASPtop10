/* global window, document, location */
// Tells the presenter which page this frame shows, so its address bar can show the real URL: once
// when the page loads, and whenever the presenter asks. The presenter's origin comes from
// <html data-presenter-origin>; nothing happens outside a frame, and only that origin may ask.
(() => {
  const origin = document.documentElement.dataset.presenterOrigin;
  if (!origin || window.parent === window) return;
  const report = () => window.parent.postMessage({ type: "nordvik:location", href: location.href }, origin);
  window.addEventListener("message", (e) => {
    if (e.source === window.parent && e.origin === origin && e.data && e.data.type === "nordvik:where") report();
  });
  report();
})();
