/* global window, document */
// The CSRF decoys' only script (their CSP allows no inline code): submits every
// form[data-autosubmit] as soon as the page is parsed, into its hidden target frame, and shows the
// page's "Thanks for visiting!" note once the forged request has gone out: when that frame loads
// the answer, or, on a page with no form (the <img> decoys), when the page and its image have loaded.
(() => {
  const thanks = () => {
    const note = document.getElementById("thanks");
    if (note) note.hidden = false;
  };
  document.addEventListener("DOMContentLoaded", () => {
    const forms = [...document.querySelectorAll("form[data-autosubmit]")];
    if (!forms.length) {
      window.addEventListener("load", thanks, { once: true });
      return;
    }
    for (const form of forms) {
      const sink = [...document.querySelectorAll("iframe")].find((f) => f.name === form.target);
      if (sink) sink.addEventListener("load", thanks, { once: true });
      else window.addEventListener("load", thanks, { once: true });
      form.submit();
    }
  });
})();
