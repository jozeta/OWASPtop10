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
// The guided stage types at a person's pace: `delays` is one wait per code point of the value (the
// first at most 3000 ms, the others at most 1000 ms, at most 120 000 ms in all) and replaces `ms`;
// `submitDelay` (at most 3000 ms) is the wait after the last key before the button is pressed. Any
// other value of either is refused as bad-message, so no message can keep a page typing for long.
// This file is the same in the shop, the portal, the intranet, Fjordpost Mail and the attacker's pages.
(() => {
  const origin = document.documentElement.dataset.presenterOrigin;
  if (!origin || window.parent === window) return;
  const report = () => window.parent.postMessage({ type: "nordvik:location", href: location.href }, origin);

  const FIELD = /^[A-Za-z][\w-]{0,40}$/;
  const ID = /^[A-Za-z0-9-]{1,32}$/;
  const MAX = 4096;
  const FIRST_KEY_MS = 3000;
  const KEY_MS = 1000;
  const TOTAL_MS = 120000;
  const SUBMIT_MS = 3000;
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
  const whole = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
  // One wait per code point, each within its cap and the sum within the total; else null.
  const keyDelays = (delays, chars) => {
    if (!Array.isArray(delays) || delays.length !== chars.length) return null;
    let sum = 0;
    for (let i = 0; i < delays.length; i += 1) {
      if (!whole(delays[i], i === 0 ? FIRST_KEY_MS : KEY_MS)) return null;
      sum += delays[i];
    }
    return sum <= TOTAL_MS ? delays.slice() : null;
  };

  const fill = (data) => {
    const id = data.id;
    if (typeof id !== "string" || !ID.test(id)) return;
    const { field, value, submit } = data;
    if (typeof field !== "string" || !FIELD.test(field) || typeof value !== "string") return refuse(id, "bad-message");
    if (submit !== undefined && (typeof submit !== "string" || (submit !== "default" && !FIELD.test(submit)))) return refuse(id, "bad-message");
    if (value.length > MAX) return refuse(id, "too-long");
    const ms = Math.min(3000, Math.max(0, Number.isFinite(data.ms) ? data.ms : 0));
    const chars = Array.from(value);
    const delays = data.delays === undefined ? null : keyDelays(data.delays, chars);
    if (data.delays !== undefined && delays === null) return refuse(id, "bad-message");
    if (data.submitDelay !== undefined && !whole(data.submitDelay, SUBMIT_MS)) return refuse(id, "bad-message");
    const submitDelay = data.submitDelay === undefined ? 0 : data.submitDelay;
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
    const press = () => {
      typing = null;
      answer({ type: "nordvik:filled", id });
      if (button) {
        if (typeof el.form.requestSubmit === "function") el.form.requestSubmit(button);
        else button.click();
      }
    };
    const done = () => {
      typing = null;
      fire(el, "change");
      if (button && submitDelay > 0) typing = setTimeout(press, submitDelay);
      else press();
    };
    if (delays) {
      // Key i comes delays[i] after key i - 1; keys with no wait between them land together.
      let at = 0;
      const key = () => {
        at += 1;
        while (at < chars.length && delays[at] === 0) at += 1;
        el.value = chars.slice(0, at).join("");
        fire(el, "input");
        if (at >= chars.length) done();
        else typing = setTimeout(key, delays[at]);
      };
      if (delays[0] > 0) typing = setTimeout(key, delays[0]);
      else key();
      return;
    }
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
