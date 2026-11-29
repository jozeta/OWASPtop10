/* global window, document, location, clearTimeout, Event */
// Tells the presenter which page this frame shows, so its address bar can show the real URL: once
// when the page loads, and whenever the presenter asks. The presenter's origin comes from
// <html data-presenter-origin>; nothing happens outside a frame, and only that origin may ask.
//
// The guided presentation also asks this page to type a lesson's payload into one of its form
// fields (`nordvik:fill`): only from the parent window at the presenter's exact origin, only into a
// visible, enabled, editable text field the message names (looked up by name, never by selector),
// with a value of at most 4096 characters. It answers `nordvik:filling` (with where the field and
// the submit button are), then `nordvik:filled`, or `nordvik:fill-refused` with one fixed reason. A
// `submit` presses the field's own form's button with requestSubmit, so the form's own checks run.
// `nordvik:fill-stop` (same sender rules) ends a typing run: no further keys, no submit, no answer.
// This file is the same in the shop, the portal, the intranet, Fjordpost Mail and the attacker's pages.
(() => {
  const origin = document.documentElement.dataset.presenterOrigin;
  if (!origin || window.parent === window) return;
  const report = () => window.parent.postMessage({ type: "nordvik:location", href: location.href }, origin);

  const FIELD = /^[A-Za-z][\w-]{0,40}$/;
  const ID = /^[A-Za-z0-9-]{1,32}$/;
  const MAX = 4096;
  const TEXT_TYPES = ["text", "search", "url", "email", "tel", "number", ""];
  let typing = null;
  let typingId = "";

  const answer = (msg) => window.parent.postMessage(msg, origin);
  const refuse = (id, reason) => answer({ type: "nordvik:fill-refused", id, reason });
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  };
  const editable = (el) => {
    const tag = el.tagName;
    if (tag === "TEXTAREA") return !el.disabled && !el.readOnly && el.getClientRects().length > 0;
    if (tag !== "INPUT") return false;
    const type = (el.getAttribute("type") || "").toLowerCase();
    return TEXT_TYPES.includes(type) && !el.disabled && !el.readOnly && el.getClientRects().length > 0;
  };
  const submitButton = (form, submit) => {
    if (!form) return null;
    const buttons = Array.from(form.querySelectorAll("button, input"));
    const isSubmit = (b) => (b.tagName === "BUTTON" ? (b.getAttribute("type") || "submit").toLowerCase() === "submit" : (b.getAttribute("type") || "").toLowerCase() === "submit");
    return buttons.find((b) => isSubmit(b) && (submit === "default" || b.name === submit)) || null;
  };
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));

  const fill = (data) => {
    const id = data.id;
    if (typeof id !== "string" || !ID.test(id)) return;
    const { field, value, submit } = data;
    if (typeof field !== "string" || !FIELD.test(field) || typeof value !== "string") return refuse(id, "bad-message");
    if (submit !== undefined && (typeof submit !== "string" || (submit !== "default" && !FIELD.test(submit)))) return refuse(id, "bad-message");
    if (value.length > MAX) return refuse(id, "too-long");
    const ms = Math.min(3000, Math.max(0, Number.isFinite(data.ms) ? data.ms : 0));
    const named = Array.from(document.getElementsByName(field)).filter((el) => el.tagName === "INPUT" || el.tagName === "TEXTAREA");
    if (named.length === 0) return refuse(id, "no-field");
    const el = named.find(editable);
    if (!el) return refuse(id, "not-editable");
    const button = submit === undefined ? null : submitButton(el.form, submit);
    if (submit !== undefined && !button) return refuse(id, "no-submit");
    if (button) {
      // Would the form accept it? Try the value, then put the old one back: a refused fill changes nothing.
      const before = el.value;
      el.value = value;
      const valid = el.form.checkValidity();
      el.value = before;
      if (!valid) return refuse(id, "invalid");
    }
    if (typing) {
      // A fill still typing is replaced: tell its sender, so it does not wait for an answer that never comes.
      clearTimeout(typing);
      refuse(typingId, "superseded");
    }
    typing = null;
    typingId = id;
    answer({ type: "nordvik:filling", id, field: rect(el), submit: button ? rect(button) : null });
    const done = () => {
      typing = null;
      fire(el, "change");
      answer({ type: "nordvik:filled", id });
      if (button) {
        if (typeof el.form.requestSubmit === "function") el.form.requestSubmit(button);
        else button.click();
      }
    };
    const steps = ms === 0 || value.length === 0 ? 1 : Math.max(1, Math.min(value.length, Math.round(ms / 30)));
    let step = 0;
    const tick = () => {
      step += 1;
      el.value = value.slice(0, Math.round((value.length * step) / steps));
      fire(el, "input");
      if (step >= steps) done();
      else typing = setTimeout(tick, ms / steps);
    };
    tick();
  };

  window.addEventListener("message", (e) => {
    if (e.source !== window.parent || e.origin !== origin || !e.data) return;
    if (e.data.type === "nordvik:where") report();
    else if (e.data.type === "nordvik:fill") fill(e.data);
    else if (e.data.type === "nordvik:fill-stop" && typing) {
      clearTimeout(typing);
      typing = null;
    }
  });
  report();
})();
