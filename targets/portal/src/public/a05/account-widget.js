/* global document, fetch, HTMLElement */
// Nordvik customer portal: the Overview's "Your account" widget. It reads the signed-in customer's account from the
// portal's own API (the absolute address in the list's `data-api`, so `overview/` with a trailing slash reads the same
// API) and writes it into the list as text, never as markup. The X-Requested-With header marks the call as the
// portal's own script, as the portal's other widgets do.
(() => {
  const list = document.querySelector("dl[data-account]");
  const status = document.querySelector("[data-account-status]");
  if (!(list instanceof HTMLElement)) return;
  const api = list.dataset.api;
  if (!api) return;
  const show = (field, text) => {
    const dd = list.querySelector('dd[data-field="' + field + '"]');
    if (dd) dd.textContent = text;
  };
  fetch(api, { credentials: "same-origin", headers: { "X-Requested-With": "XMLHttpRequest" } })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error("HTTP " + res.status))))
    .then((a) => {
      show("name", String(a.name));
      show("city", String(a.city));
      show("refundAccount", String(a.refundAccount));
      show("openInvoices", String(a.openInvoices));
    })
    .catch(() => {
      if (status) status.textContent = "Your account could not be loaded. Try again later.";
    });
})();
