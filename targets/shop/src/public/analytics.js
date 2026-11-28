/* global window, document, navigator */
// The shop's search analytics: sends the search term to the shop. The page hands it over either as
// window.searchTerm (an inline script) or as a JSON data block (id "search-data").
(() => {
  const block = document.getElementById("search-data");
  const term = window.searchTerm || (block ? JSON.parse(block.textContent || "null")?.term : undefined);
  if (term) navigator.sendBeacon("analytics", term);
})();
