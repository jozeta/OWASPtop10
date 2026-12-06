// Fjordpost Mail's pages. Every interpolated value goes through the auto-escaping `html` tag: the
// mail text comes from the portal, which an attacker can steer, so nothing in it is markup.
import type { Message } from "./store.ts";

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

export class Safe {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
  toString(): string {
    return this.value;
  }
}

/** Tagged template: escapes interpolated values unless they are `Safe` markup or arrays of it. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Safe {
  const part = (v: unknown): string => (v instanceof Safe ? v.value : Array.isArray(v) ? v.map(part).join("") : escapeHtml(String(v ?? "")));
  return new Safe(strings.reduce((out, s, i) => out + s + (i < values.length ? part(values[i]) : ""), ""));
}

/** No saved or suggested values (see the portal's views.ts): a password is a CSS-masked text field. */
const QUIET = new Safe('autocomplete="off" autocapitalize="none" spellcheck="false" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other"');

/** `YYYY-MM-DD HH:MM:SS`, UTC. */
export const stamp = (at: number): string => new Date(at).toISOString().slice(0, 19).replace("T", " ");

/**
 * An http:// or https:// URL in a message, as a mail client links it: up to whitespace, a quote or a "<", at most 2000
 * characters. No other scheme is linked (no javascript:, no data:), and the `html` tag escapes the href.
 */
const URL_IN_TEXT = /https?:\/\/[^\s<>"']{1,2000}/g;

/** The text, escaped, with every http(s) URL in it as a link (A04 R12: a poisoned reset link looks like a link). */
export function linkify(text: string): Safe {
  const parts: Safe[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_IN_TEXT)) {
    parts.push(html`${text.slice(last, m.index)}<a href="${m[0]}">${m[0]}</a>`);
    last = m.index + m[0].length;
  }
  parts.push(html`${text.slice(last)}`);
  return html`${parts}`;
}

/**
 * A whole page: the bar on top (with `who`, the signed-in mailbox, if any) and `main`. Like the
 * targets' pages it carries the presenter's origin and loads frame.js, so the Victim pane's address
 * bar can show where it is and the guided presentation can type into its sign-in.
 */
function page(presenterOrigin: string, title: string, who: Safe | "", main: Safe): string {
  return html`<!doctype html>
<html lang="en" data-presenter-origin="${presenterOrigin}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · Fjordpost Mail</title>
<link rel="stylesheet" href="/static/mail.css">
<script src="/static/frame.js" defer></script>
</head>
<body>
<header class="bar"><span class="brand">Fjordpost</span><span class="tagline">Mail</span>${who}</header>
<main>
${main}
</main>
</body>
</html>`.value;
}

export const loginPage = (presenterOrigin: string, address: string, message?: string): string =>
  page(
    presenterOrigin,
    "Sign in",
    "",
    html`<h1>Sign in to your mailbox</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : html`<p class="muted">Your Fjordpost address and mail password.</p>`}
<form method="post" action="login" autocomplete="off" class="stack-form">
<label>Address<input name="address" value="${address}" ${QUIET} required></label>
<label>Password<input name="secret" type="text" class="masked" ${QUIET} required></label>
<p class="actions"><button type="submit">Sign in</button></p>
</form>`,
  );

/**
 * The inbox, newest first, as a mail app lists it: the newest message open, each older one a line
 * (subject, sender, time) that opens on a click. Every message's text is in the page, so a curl of the
 * inbox reads them all; the list fits the Victim pane with ten messages.
 */
export const inboxPage = (presenterOrigin: string, address: string, messages: Message[]): string =>
  page(
    presenterOrigin,
    "Inbox",
    html`<form method="post" action="logout" autocomplete="off" class="who"><span>${address}</span><button type="submit" class="secondary">Sign out</button></form>`,
    html`<h1 class="visually-hidden">Inbox</h1>
${
  messages.length
    ? html`<ol class="messages">${messages.map(
        (m, i) => html`<li><details${i === 0 ? new Safe(" open") : ""}>
<summary><h2>${m.subject}</h2><span class="meta">${m.from} · <time datetime="${new Date(m.at).toISOString()}">${stamp(m.at)}</time></span></summary>
<p class="text">${linkify(m.text)}</p>
</details></li>`,
      )}</ol>`
    : html`<p class="muted">No messages yet.</p>`
}`,
  );
