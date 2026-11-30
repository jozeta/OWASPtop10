/* global window, document, location, clearTimeout, Event, getComputedStyle, TextEncoder */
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
// `nordvik:snapshot` (same sender rules) asks for the page as it is now, for the guided stage's Back
// ("as it was"): it answers `nordvik:snapshot` with the page serialised (see the snapshot section), or
// `nordvik:snapshot-refused` with one fixed reason.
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

  // ---- the snapshot: this page as it is now, for the guided stage's still ----------------------------
  // The page's DOM in the narrow grammar the presenter checks again (presenter/src/snapshot.ts): only the
  // elements, attributes and style properties listed here, each element's computed style inlined
  // (inherited values where they change, the others where they differ from CSS's initial value; the
  // still starts every element from `all: unset`). Never a script, an event handler, a link or any other
  // URL, a frame, an object, a form's action, or an image (an empty box of its size instead); inputs,
  // textareas and selects lose their values (a button's label stays). Too big a page is refused, not cut.
  const SNAP_MAX = 524288;
  const SNAP_NODES = 20000;
  const SNAP_DEPTH = 400;
  const SNAP_TAGS = [
    "div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd",
    "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup", "col",
    "fieldset", "legend", "label", "input", "textarea", "select", "option", "optgroup", "button",
    "header", "footer", "main", "nav", "section", "article", "aside", "figure", "figcaption",
    "pre", "code", "kbd", "samp", "strong", "em", "b", "i", "u", "s", "small", "mark", "sub", "sup",
    "br", "hr", "blockquote", "q", "abbr", "time", "details", "summary", "address", "cite", "del", "ins",
    "output", "progress", "meter", "data", "var", "wbr", "dfn",
  ];
  const SNAP_SVG = ["svg", "g", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse"];
  // Kept as an empty box of the same size; their content and URLs never.
  const SNAP_BOX = ["img", "picture", "video", "audio", "canvas", "iframe", "object", "embed"];
  // Left out with everything in them.
  const SNAP_SKIP = ["script", "style", "link", "meta", "template", "noscript", "title", "base", "head", "html", "body"];
  const SNAP_VOID = ["br", "hr", "input", "col", "wbr"];
  const SNAP_ATTRS = [
    "style", "type", "placeholder", "colspan", "rowspan", "disabled", "readonly", "multiple", "rows", "cols", "size", "open", "dir", "lang",
    "viewBox", "width", "height", "d", "points", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
    "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill-rule", "clip-rule", "transform", "preserveAspectRatio", "xmlns", "opacity", "fill-opacity", "stroke-opacity",
  ];
  // The input types whose value is a label, not what someone typed.
  const SNAP_LABELS = ["submit", "button", "reset"];
  const SNAP_INHERITED = [
    "color", "font-family", "font-size", "font-weight", "font-style", "font-variant-numeric", "line-height", "letter-spacing", "word-spacing",
    "text-align", "text-transform", "text-indent", "white-space", "word-break", "overflow-wrap", "visibility", "list-style-type", "list-style-position",
    "border-collapse", "border-spacing", "fill", "stroke", "stroke-width",
  ];
  // The other properties, with their initial values as computed styles show them.
  const SNAP_INITIAL = {
    "display": "inline",
    "position": "static",
    "top": "auto",
    "right": "auto",
    "bottom": "auto",
    "left": "auto",
    "z-index": "auto",
    "float": "none",
    "clear": "none",
    "box-sizing": "content-box",
    "min-width": "auto",
    "min-height": "auto",
    "max-width": "none",
    "max-height": "none",
    "margin-top": "0px",
    "margin-right": "0px",
    "margin-bottom": "0px",
    "margin-left": "0px",
    "padding-top": "0px",
    "padding-right": "0px",
    "padding-bottom": "0px",
    "padding-left": "0px",
    "border-top-style": "none",
    "border-top-width": "0px",
    "border-top-color": "currentcolor",
    "border-right-style": "none",
    "border-right-width": "0px",
    "border-right-color": "currentcolor",
    "border-bottom-style": "none",
    "border-bottom-width": "0px",
    "border-bottom-color": "currentcolor",
    "border-left-style": "none",
    "border-left-width": "0px",
    "border-left-color": "currentcolor",
    "border-top-left-radius": "0px",
    "border-top-right-radius": "0px",
    "border-bottom-right-radius": "0px",
    "border-bottom-left-radius": "0px",
    "background-color": "rgba(0, 0, 0, 0)",
    "background-image": "none",
    "background-size": "auto",
    "background-position": "0% 0%",
    "background-repeat": "repeat",
    "overflow-x": "visible",
    "overflow-y": "visible",
    "opacity": "1",
    "box-shadow": "none",
    "transform": "none",
    "text-decoration-line": "none",
    "text-decoration-style": "solid",
    "text-decoration-color": "currentcolor",
    "text-overflow": "clip",
    "vertical-align": "baseline",
    "flex-direction": "row",
    "flex-wrap": "nowrap",
    "justify-content": "normal",
    "align-items": "normal",
    "align-self": "auto",
    "align-content": "normal",
    "flex-grow": "0",
    "flex-shrink": "1",
    "flex-basis": "auto",
    "order": "0",
    "row-gap": "normal",
    "column-gap": "normal",
    "grid-template-columns": "none",
    "grid-template-rows": "none",
    "grid-column-start": "auto",
    "grid-column-end": "auto",
    "grid-row-start": "auto",
    "grid-row-end": "auto",
    "grid-auto-flow": "row",
    "object-fit": "fill",
    "table-layout": "auto",
    "appearance": "none",
  };
  const SNAP_SIZED = ["width", "height"];
  // A value that could load, import, run or escape is left out (the presenter refuses it, too).
  const SNAP_BAD = /url\s*\(|image-set|image\s*\(|cross-fade|element\s*\(|src\s*\(|attr\s*\(|expression|binding|behavior|javascript|@|\\|\/\*|[{};]/i;
  // eslint-disable-next-line no-control-regex -- control characters are dropped, the presenter refuses them
  const SNAP_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
  const TOO_BIG = {};
  const escText = (s) => s.replace(SNAP_CONTROL, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const escAttr = (s) => escText(s).replace(/"/g, "&quot;");

  const snapStyle = (cs, parent, sized, box) => {
    const out = [];
    const get = (p) => cs.getPropertyValue(p) || "";
    const put = (p, v) => {
      if (v && !SNAP_BAD.test(v) && !/["<>]/.test(v.replace(/"[^"\\]*"/g, ""))) out.push(`${p}:${v};`);
    };
    for (const p of SNAP_INHERITED) {
      const v = get(p);
      if (!parent || parent.getPropertyValue(p) !== v) put(p, v);
    }
    const image = get("background-image");
    const withImage = image !== "" && image !== "none" && !SNAP_BAD.test(image);
    const line = get("text-decoration-line");
    const display = get("display");
    for (const p of Object.keys(SNAP_INITIAL)) {
      const v = get(p);
      const side = /^border-(top|right|bottom|left)-(width|color)$/.exec(p);
      if (side) {
        if (get(`border-${side[1]}-style`) !== "none" && get(`border-${side[1]}-style`) !== "") put(p, v);
      } else if (p === "background-image" || p === "background-size" || p === "background-position" || p === "background-repeat") {
        if (withImage) put(p, v);
      } else if (p === "text-decoration-style" || p === "text-decoration-color") {
        if (line !== "" && line !== "none") put(p, v);
      } else if (p === "display" && box && (v === "inline" || v === "")) {
        put(p, "inline-block");
      } else if (v !== SNAP_INITIAL[p]) put(p, v);
    }
    if (sized || box || (display !== "inline" && display !== "")) {
      for (const p of SNAP_SIZED) {
        const v = get(p);
        if (v !== "auto") put(p, v);
      }
    }
    return out.join("");
  };

  const snapAttrs = (el, tag, style) => {
    let out = style ? ` style="${escAttr(style)}"` : "";
    if (tag === "span" && SNAP_BOX.includes(el.localName)) return out;
    for (const a of SNAP_ATTRS) {
      const v = a === "style" ? null : el.getAttribute(a);
      if (v !== null) out += ` ${a}="${escAttr(v)}"`;
    }
    const value = el.getAttribute("value");
    if (tag === "input" && value !== null && el.getAttribute("type") !== null && SNAP_LABELS.includes(el.getAttribute("type").toLowerCase())) out += ` value="${escAttr(value)}"`;
    return out;
  };

  const serialise = () => {
    const out = [];
    let size = 0;
    let nodes = 0;
    const push = (s) => {
      size += s.length;
      if (size > SNAP_MAX) throw TOO_BIG;
      out.push(s);
    };
    const walk = (node, parentCs, inSvg, depth, tagOverride) => {
      nodes += 1;
      if (nodes > SNAP_NODES) throw TOO_BIG;
      if (node.nodeType === 3) {
        const t = escText(node.data);
        if (t !== "") push(t);
        return;
      }
      if (node.nodeType !== 1 || depth > SNAP_DEPTH) return;
      const name = node.localName;
      let tag = tagOverride;
      if (!tag) {
        if (inSvg) tag = SNAP_SVG.includes(name) && name !== "svg" ? name : null;
        else if (name === "svg") tag = "svg";
        else if (SNAP_SKIP.includes(name)) tag = null;
        else tag = SNAP_TAGS.includes(name) ? name : "span";
      }
      if (!tag) return;
      const box = !inSvg && SNAP_BOX.includes(name);
      const cs = getComputedStyle(node);
      const hidden = cs.getPropertyValue("display") === "none";
      const style = hidden ? "display:none;" : snapStyle(cs, parentCs, name === "svg", box);
      push(`<${tag}${snapAttrs(node, tag, style)}>`);
      if (SNAP_VOID.includes(tag) && !inSvg) return;
      if (!hidden && !box && tag !== "textarea") {
        const kids = node.childNodes;
        if (tag === "pre" && kids[0] && kids[0].nodeType === 3 && kids[0].data.startsWith("\n")) push("\n");
        for (let i = 0; i < kids.length; i += 1) walk(kids[i], cs, inSvg || tag === "svg", depth + 1, null);
      }
      push(`</${tag}>`);
    };
    const root = document.documentElement;
    const rootCs = getComputedStyle(root);
    const rootStyle = snapStyle(rootCs, null, false, false);
    push(`<html${rootStyle ? ` style="${escAttr(rootStyle)}"` : ""}${root.getAttribute("lang") !== null ? ` lang="${escAttr(root.getAttribute("lang"))}"` : ""}><head></head>`);
    if (!document.body) throw TOO_BIG;
    walk(document.body, rootCs, false, 0, "body");
    push("</html>");
    return out.join("");
  };

  const snapshot = (data) => {
    const id = data.id;
    if (typeof id !== "string" || !ID.test(id)) return;
    let html;
    try {
      html = serialise();
    } catch (err) {
      return answer({ type: "nordvik:snapshot-refused", id, reason: err === TOO_BIG ? "too-large" : "failed" });
    }
    if (new TextEncoder().encode(html).length > SNAP_MAX) return answer({ type: "nordvik:snapshot-refused", id, reason: "too-large" });
    answer({ type: "nordvik:snapshot", id, html });
  };

  window.addEventListener("message", (e) => {
    if (e.source !== window.parent || e.origin !== origin || !e.data) return;
    if (e.data.type === "nordvik:where") report();
    else if (e.data.type === "nordvik:snapshot") snapshot(e.data);
    else if (e.data.type === "nordvik:fill") fill(e.data);
    else if (e.data.type === "nordvik:fill-stop" && typing) {
      clearTimeout(typing);
      typing = null;
    }
  });
  report();
})();
