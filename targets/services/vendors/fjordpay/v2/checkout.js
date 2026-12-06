/*! Fjordpay Checkout 2.4.1 | (c) Fjordpay AB | https://docs.fjordpay.example/checkout */
(function () {
  "use strict";
  var VERSION = "2.4.1";
  var script = document.currentScript;
  // card-form.js sits next to this file on the CDN.
  var base = script && script.src ? script.src.replace(/[^/]*$/, "") : "";

  function ready(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }

  function mount() {
    var form = document.querySelector("form[data-fjordpay]");
    if (form && window.FjordpayCardForm) window.FjordpayCardForm.mount(form);
  }

  window.Fjordpay = { version: VERSION };
  // A page that ships its own copy of the card form (self-hosted, with its own integrity) loads nothing more.
  if (window.FjordpayCardForm) {
    ready(mount);
    return;
  }
  var tag = document.createElement("script");
  tag.src = base + "card-form.js";
  tag.addEventListener("load", function () { ready(mount); });
  document.head.appendChild(tag);
})();
