/* global window, document */
// The checkout's own script (A08 script-without-sri): when a Fjordpay script does not load (the CDN is down, or the
// browser refused a file whose integrity did not match), card payments cannot work, so the page says so and turns
// the card form off. The error fires while the page is still being parsed, so the notice is drawn once it is ready.
(function () {
  "use strict";
  var failed = false;

  function show() {
    var notice = document.querySelector("[data-pay-unavailable]");
    var form = document.querySelector("form[data-fjordpay]");
    if (notice) notice.hidden = false;
    if (form) {
      var controls = form.querySelectorAll("input[name=cardnumber], button");
      for (var i = 0; i < controls.length; i++) controls[i].disabled = true;
    }
  }

  window.addEventListener(
    "error",
    function (event) {
      var el = event.target;
      if (!el || el.tagName !== "SCRIPT" || !/\/fjordpay\//.test(el.src || "") || failed) return;
      failed = true;
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show);
      else show();
    },
    true,
  );
})();
