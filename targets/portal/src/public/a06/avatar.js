/* global document, fetch, HTMLElement, HTMLFormElement, HTMLImageElement, HTMLInputElement */
// Nordvik customer portal: Account → Profile picture. Sends the chosen PNG to the portal's own API as the request's
// body (`PUT api/avatar`, `image/png`, the address in the form's `data-api`), shows the answer's text in the status
// line (as text, never as markup), and loads the new thumbnail.
(() => {
  const form = document.querySelector("form[data-avatar-form]");
  const input = form && form.querySelector('input[type="file"]');
  const status = document.querySelector("[data-avatar-status]");
  const img = document.querySelector("img[data-avatar]");
  const empty = document.querySelector("[data-avatar-empty]");
  if (!(form instanceof HTMLFormElement) || !(input instanceof HTMLInputElement) || !(status instanceof HTMLElement)) return;
  const api = form.dataset.api;
  if (!api) return;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const file = input.files && input.files[0];
    if (!file) return;
    status.textContent = "Uploading…";
    fetch(api, { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "image/png" }, body: file })
      .then((res) => res.text().then((text) => ({ ok: res.ok, text: text.trim() })))
      .then(({ ok, text }) => {
        status.textContent = text || "The picture could not be uploaded.";
        if (ok && img instanceof HTMLImageElement && img.dataset.src) {
          img.src = img.dataset.src + "?t=" + Date.now();
          img.hidden = false;
          if (empty instanceof HTMLElement) empty.hidden = true;
        }
      })
      .catch(() => {
        status.textContent = "The picture could not be uploaded. Try again later.";
      });
  });
})();
