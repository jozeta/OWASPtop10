// Nordvik Ops · Logs, the page (A09 R2): the viewer a lesson mode serves at `ops/logs`, one look on every target (the
// intranet's ops-log.php writes the same markup). Every logged value is untrusted, so everything that goes into the
// page passes through escapeHtml; the log is one text node in one <pre>, so a highlight can mark any part of a line.
// Light only, no script but frame.js, no form.
import type { OpsView } from "./store.ts";

/** HTML-escapes text for an element's content or a quoted attribute. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** The whole page. `source` is the system's name ("shop", "portal"); `presenterOrigin` goes to frame.js. */
export function opsLogPage(o: { source: string; presenterOrigin: string; view: OpsView }): string {
  const { lines, alerts, notice } = o.view;
  const alertsHtml =
    alerts.length === 0
      ? '<p class="ops-empty">No alerts.</p>'
      : `<ul class="ops-alerts">${alerts.map((a) => `<li class="ops-alert"><time>${escapeHtml(a.time)}</time> <strong>${escapeHtml(a.title)}</strong> <span>${escapeHtml(a.detail)}</span></li>`).join("")}</ul>`;
  // The pre sits in a scroller of its own: a highlight's <mark> splits the pre's text, and the pre must stay one block.
  const logHtml = lines.length === 0 ? '<div class="ops-scroll"><pre class="ops-lines ops-empty">No log entries.</pre></div>' : `<div class="ops-scroll"><pre class="ops-lines">${escapeHtml(lines.join("\n"))}</pre></div>`;
  const noticeHtml = notice === undefined ? "" : `<p class="ops-notice" role="status">${escapeHtml(notice)}</p>\n`;
  return `<!doctype html>
<html lang="en" data-presenter-origin="${escapeHtml(o.presenterOrigin)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Logs · Nordvik Ops</title>
<link rel="stylesheet" href="/static/ops/ops.css">
<script src="/static/frame.js" defer></script>
</head>
<body class="ops">
<header class="ops-top"><span class="ops-brand">Nordvik Ops · Logs</span><span class="ops-source">${escapeHtml(o.source)}</span><a class="ops-refresh" href="logs">Refresh</a></header>
<main class="ops-main">
${noticeHtml}<section class="ops-panel" aria-labelledby="ops-alerts-title"><h2 id="ops-alerts-title">Alerts</h2>${alertsHtml}</section>
<section class="ops-panel" aria-labelledby="ops-log-title"><h2 id="ops-log-title">Log</h2>${logHtml}</section>
</main>
</body>
</html>
`;
}
