// The A10 feature pages: a message with a link preview, the company logo, the webhook test and the
// invoice import. Ordinary, safe code: everything the worker sent (titles, snippets, bodies, errors)
// is untrusted text, so it goes through the auto-escaping `html` tag, control characters become a
// middle dot, and nothing is put in an attribute but the escaped, quoted form values. A refusal shows
// its message over an empty form (nothing typed is echoed) and never carries a token. The logo page's
// text box is taller (twelve lines) and reads a NUL as a line break, so a NUL-separated file such as
// /proc/self/environ reads as a list; every other control character is still a middle dot.
import { SHOWN_TEXT, clip } from "./client.ts";
import type { FetchResult } from "../../../fetcher/src/types.ts";
import { QUIET, html, multiLine, oneLine, portal } from "../views.ts";
import type { PortalNav, Safe } from "../views.ts";

type Result = FetchResult | undefined;
const at = (nav: PortalNav, path: string) => `${nav.base}/${path}`;

const refusal = (r: FetchResult & { kind: "refused" }) => html`<p class="alert" role="alert">${oneLine(r.message)}</p>`;
const unexpected = html`<p class="alert" role="alert">The link service sent an unexpected answer.</p>`;
const pre = (body: string | undefined): Safe => (body ? html`<pre class="body">${multiLine(clip(body, SHOWN_TEXT))}</pre>` : html``);
const logoPre = (body: string | undefined): Safe => (body ? html`<pre class="body tall">${multiLine(clip(body, SHOWN_TEXT).replaceAll("\u0000", "\n"))}</pre>` : html``);

/** The echo of a field's value: only when the answer was not a refusal, so a refusal leaves the form empty. */
const echo = (result: Result, value: string | undefined): string => (result?.kind === "refused" ? "" : (value ?? ""));

export function messagesPage(nav: PortalNav, s: { result?: Result; message?: string; link?: string }): string {
  const r = s.result;
  const card =
    r === undefined
      ? html``
      : r.kind === "refused"
        ? refusal(r)
        : r.kind === "preview"
          ? html`<article class="link-card" aria-label="Link preview"><h2>${oneLine(r.title)}</h2><p>${oneLine(r.description)}</p><p class="muted small">${oneLine(r.snippet)}</p><p class="host">${oneLine(r.host)}</p></article>`
          : unexpected;
  return portal(
    "Messages",
    nav,
    html`<h1>Message customer service</h1>
<form method="post" action="${at(nav, "messages")}" class="stack-form wide" autocomplete="off">
<label>Message<textarea name="message" rows="2" ${QUIET}>${echo(r, s.message)}</textarea></label>
<label>Link<input name="link" value="${echo(r, s.link)}" ${QUIET}></label>
<p class="actions"><button type="submit">Preview link</button></p>
</form>
${card}`,
  );
}

export function logoPage(nav: PortalNav, s: { result?: Result; hasLogo: boolean; logo?: string }): string {
  const r = s.result;
  const answer =
    r === undefined
      ? html``
      : r.kind === "refused"
        ? refusal(r)
        : r.kind === "logo" && r.image
          ? html`<p class="notice" role="status">Logo saved.</p>`
          : r.kind === "logo" && r.notImage
            ? html`<div class="alert" role="alert">That link is not an image (${oneLine(r.notImage.contentType)}, ${r.notImage.bytes} bytes).${logoPre(r.notImage.text)}</div>`
            : unexpected;
  return portal(
    "Company logo",
    nav,
    html`<h1>Company logo</h1>
<form method="post" action="${at(nav, "account/logo")}" class="row-form" autocomplete="off">
<label>Logo address<input name="logo" value="${echo(r, s.logo)}" ${QUIET}></label>
<button type="submit">Import logo</button>
</form>
${answer}${s.hasLogo ? html`<p class="logo-row"><img class="logo" src="${at(nav, "account/logo/image")}" alt="Your company logo"></p>` : ""}`,
  );
}

export function webhookPage(nav: PortalNav, s: { result?: Result; endpoint?: string }): string {
  const r = s.result;
  const answer =
    r === undefined
      ? html``
      : r.kind === "refused"
        ? refusal(r)
        : r.kind === "webhook" && r.delivered
          ? html`<p class="notice" role="status">${r.delivered.remoteIp ? `Delivered: ${r.delivered.status === 0 ? "answered without an HTTP status," : `HTTP ${r.delivered.status}`} from ${oneLine(r.delivered.remoteIp)} ${r.delivered.ms === undefined ? "" : `in ${r.delivered.ms} ms`}`.trimEnd() : `Test event delivered (${r.delivered.status === 0 ? "answered without an HTTP status" : `HTTP ${r.delivered.status}`}).`}</p>${pre(r.delivered.body)}`
          : r.kind === "webhook" && r.failed
            ? html`<p class="alert" role="alert">Could not deliver: ${oneLine(r.failed.error)}</p>`
            : unexpected;
  return portal(
    "Webhook",
    nav,
    html`<h1>Send a test event</h1>
<form method="post" action="${at(nav, "integrations/webhook")}" class="row-form" autocomplete="off">
<label>Endpoint address<input name="endpoint" value="${echo(r, s.endpoint)}" ${QUIET}></label>
<button type="submit">Send test event</button>
</form>
${answer}`,
  );
}

export function importPage(nav: PortalNav, s: { result?: Result; source?: string }): string {
  const r = s.result;
  const answer =
    r === undefined
      ? html``
      : r.kind === "refused"
        ? refusal(r)
        : r.kind === "import"
          ? html`<p class="notice" role="status">Thanks. We will import the invoice in a few minutes.</p>`
          : unexpected;
  return portal(
    "Import an invoice",
    nav,
    html`<h1>Import a supplier invoice</h1>
<form method="post" action="${at(nav, "invoices/import")}" class="row-form" autocomplete="off">
<label>Invoice link<input name="source" value="${echo(r, s.source)}" ${QUIET}></label>
<button type="submit">Import invoice</button>
</form>
${answer}`,
  );
}
