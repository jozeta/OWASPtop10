/* global window, document, location */
// Tells the presenter which page this frame shows, so its address bar can show the real URL. The
// presenter's origin comes from <html data-presenter-origin>; nothing happens outside a frame.
(() => {
  const origin = document.documentElement.dataset.presenterOrigin;
  if (!origin || window.parent === window) return;
  window.parent.postMessage({ type: "nordvik:location", href: location.href }, origin);
})();
