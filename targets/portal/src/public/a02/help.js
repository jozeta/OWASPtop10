/* global document, location, window, URLSearchParams */
// VULNERABLE ON PURPOSE: A02 token-in-localstorage
// The search term in the URL fragment (#q=…) is written into the page as HTML: a DOM XSS (R11). The page shown is the same in every mode.
(() => {
  const results = document.getElementById("results");
  const form = document.getElementById("help-form");
  const input = document.getElementById("help-q");
  const show = () => {
    const q = new URLSearchParams(location.hash.slice(1)).get("q");
    if (q === null) {
      results.textContent = "";
      return;
    }
    // eslint-disable-next-line no-unsanitized/property -- intentional demo vulnerability (A02 token-in-localstorage)
    results.innerHTML = "No results for " + q; // nosemgrep -- intentional demo vulnerability
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    location.hash = "q=" + encodeURIComponent(input.value);
    show();
  });
  window.addEventListener("hashchange", show);
  show();
})();
