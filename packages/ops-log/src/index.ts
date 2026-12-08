// Nordvik Ops · Logs (A09): the store, the page and the folder the targets serve ops.css from (`/static/ops/`).
import { fileURLToPath } from "node:url";

export { LINE_MAX, MAX_ALERTS, MAX_LINES, OpsLog, VIEW_LINES, boundLine, escapeControls } from "./store.ts";
export type { OpsAlert, OpsLogger, OpsView } from "./store.ts";
export { escapeHtml, opsLogPage } from "./page.ts";

/** The package's static folder (ops.css), which the shop and the portal serve at `/static/ops`. */
export const OPS_STATIC = fileURLToPath(new URL("../static/", import.meta.url));
