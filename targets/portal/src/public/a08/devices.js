/* global document, fetch, HTMLElement */
// Nordvik customer portal: Devices. Keeps the table and the update log current: every 2 s it reads the page's own API
// (`api/devices`, the address in <main data-api>) and writes the first device's state, last seen and log as text, never
// as markup. Once the laptop has answered a check, the notice that it will check goes.
(() => {
  const main = document.querySelector("main[data-api]");
  const api = main instanceof HTMLElement ? main.dataset.api : undefined;
  if (!api) return;
  const state = document.querySelector("[data-device-state]");
  const seen = document.querySelector("[data-device-seen]");
  const log = document.querySelector("[data-device-log]");
  const noLog = document.querySelector("[data-device-nolog]");
  const checking = document.querySelector("[data-device-checking]");
  const refresh = () => {
    fetch(api, { credentials: "same-origin", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        const d = body && Array.isArray(body.devices) ? body.devices[0] : null;
        if (!d) return;
        if (state instanceof HTMLElement && typeof d.state === "string") state.textContent = d.state;
        if (seen instanceof HTMLElement && typeof d.seen === "string") seen.textContent = d.seen;
        // The check has been answered: the notice that it will happen goes.
        if (checking instanceof HTMLElement && d.status !== "checking" && d.checkPending === false) checking.hidden = true;
        if (log instanceof HTMLElement && typeof d.log === "string") {
          if (log.textContent !== d.log) log.textContent = d.log;
          log.hidden = d.log === "";
          if (noLog instanceof HTMLElement) noLog.hidden = d.log !== "";
        }
      })
      .catch(() => {})
      .finally(() => setTimeout(refresh, 2000));
  };
  setTimeout(refresh, 2000);
})();
