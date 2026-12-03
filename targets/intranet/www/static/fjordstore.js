/* global document, location, fetch */
// Fjordstore NAS-2400 console: the Status panel reads the status script (its data-status, relative to the page) and
// shows its answer as text. Nothing it reads is ever parsed as HTML.
"use strict";
(function () {
  var panel = document.querySelector("pre[data-status]");
  if (!panel) return;
  var url = new URL(panel.getAttribute("data-status"), document.baseURI);
  if (url.origin !== location.origin) return;
  fetch(url.href, { credentials: "same-origin", cache: "no-store" })
    .then(function (res) {
      if (!res.ok) throw new Error(String(res.status));
      return res.text();
    })
    .then(function (text) {
      panel.textContent = text.slice(0, 4096).replace(/\s+$/, "");
    })
    .catch(function () {
      panel.textContent = "The status service did not answer.";
    });
})();
