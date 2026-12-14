import type { Router } from "express";
import type pg from "pg";
import type { Tracer } from "../../../../packages/trace/src/client.ts";
import type { Mode } from "../../../../packages/trace/src/types.ts";
import { A02_VARIANTS } from "../a02/index.ts";
import { A10_VARIANTS } from "../ssrf/index.ts";
import { LODASH_VARIANTS } from "./lodash-pollution/host.ts";
import { IMAGEMAGICK_VARIANTS } from "./imagemagick-file-read/index.ts";
import { DESERIALIZATION_VARIANTS } from "./insecure-deserialization/index.ts";
import { UPDATE_VARIANTS } from "./unsigned-update/index.ts";
import { fixed as stuffingFixed } from "./credential-stuffing/fixed.ts";
import { naive as stuffingNaive } from "./credential-stuffing/naive.ts";
import { vulnerable as stuffingVulnerable } from "./credential-stuffing/vulnerable.ts";
import { fixed as csrfAutoPostFixed } from "./csrf-auto-post/fixed.ts";
import { naive as csrfAutoPostNaive } from "./csrf-auto-post/naive.ts";
import { vulnerable as csrfAutoPostVulnerable } from "./csrf-auto-post/vulnerable.ts";
import { fixed as csrfGetFixed } from "./csrf-get/fixed.ts";
import { naive as csrfGetNaive } from "./csrf-get/naive.ts";
import { vulnerable as csrfGetVulnerable } from "./csrf-get/vulnerable.ts";
import { fixed as csrfTokenFixed } from "./csrf-token-unchecked/fixed.ts";
import { naive as csrfTokenNaive } from "./csrf-token-unchecked/naive.ts";
import { vulnerable as csrfTokenVulnerable } from "./csrf-token-unchecked/vulnerable.ts";
import { fixed as forcedFixed } from "./forced-browsing/fixed.ts";
import { naive as forcedNaive } from "./forced-browsing/naive.ts";
import { vulnerable as forcedVulnerable } from "./forced-browsing/vulnerable.ts";
import { fixed as horizontalFixed } from "./horizontal-password/fixed.ts";
import { naive as horizontalNaive } from "./horizontal-password/naive.ts";
import { vulnerable as horizontalVulnerable } from "./horizontal-password/vulnerable.ts";
import { fixed as idorIdFixed } from "./idor-invoice-id/fixed.ts";
import { naive as idorIdNaive } from "./idor-invoice-id/naive.ts";
import { vulnerable as idorIdVulnerable } from "./idor-invoice-id/vulnerable.ts";
import { fixed as idorUuidFixed } from "./idor-uuid-leak/fixed.ts";
import { naive as idorUuidNaive } from "./idor-uuid-leak/naive.ts";
import { vulnerable as idorUuidVulnerable } from "./idor-uuid-leak/vulnerable.ts";
import { fixed as massFixed } from "./mass-assignment/fixed.ts";
import { naive as massNaive } from "./mass-assignment/naive.ts";
import { vulnerable as massVulnerable } from "./mass-assignment/vulnerable.ts";
import { fixed as missingFunctionFixed } from "./missing-function-check/fixed.ts";
import { naive as missingFunctionNaive } from "./missing-function-check/naive.ts";
import { vulnerable as missingFunctionVulnerable } from "./missing-function-check/vulnerable.ts";
import { fixed as openRedirectFixed } from "./open-redirect/fixed.ts";
import { naive as openRedirectNaive } from "./open-redirect/naive.ts";
import { vulnerable as openRedirectVulnerable } from "./open-redirect/vulnerable.ts";
import { fixed as enumMessagesFixed } from "./user-enum-messages/fixed.ts";
import { naive as enumMessagesNaive } from "./user-enum-messages/naive.ts";
import { vulnerable as enumMessagesVulnerable } from "./user-enum-messages/vulnerable.ts";
import { fixed as enumTimingFixed } from "./user-enum-timing/fixed.ts";
import { naive as enumTimingNaive } from "./user-enum-timing/naive.ts";
import { vulnerable as enumTimingVulnerable } from "./user-enum-timing/vulnerable.ts";
import { fixed as logoutFixed } from "./session-logout/fixed.ts";
import { naive as logoutNaive } from "./session-logout/naive.ts";
import { vulnerable as logoutVulnerable } from "./session-logout/vulnerable.ts";
import { fixed as sidUrlFixed } from "./session-id-in-url/fixed.ts";
import { naive as sidUrlNaive } from "./session-id-in-url/naive.ts";
import { vulnerable as sidUrlVulnerable } from "./session-id-in-url/vulnerable.ts";
import { fixed as resetTokenFixed } from "./predictable-reset-token/fixed.ts";
import { naive as resetTokenNaive } from "./predictable-reset-token/naive.ts";
import { vulnerable as resetTokenVulnerable } from "./predictable-reset-token/vulnerable.ts";
import { fixed as mfaBruteFixed } from "./mfa-code-brute-force/fixed.ts";
import { naive as mfaBruteNaive } from "./mfa-code-brute-force/naive.ts";
import { vulnerable as mfaBruteVulnerable } from "./mfa-code-brute-force/vulnerable.ts";
import { fixed as mfaSkipFixed } from "./mfa-step-skipped/fixed.ts";
import { naive as mfaSkipNaive } from "./mfa-step-skipped/naive.ts";
import { vulnerable as mfaSkipVulnerable } from "./mfa-step-skipped/vulnerable.ts";
import { fixed as verticalFixed } from "./vertical-admin-api/fixed.ts";
import { naive as verticalNaive } from "./vertical-admin-api/naive.ts";
import { vulnerable as verticalVulnerable } from "./vertical-admin-api/vulnerable.ts";
import { fixed as verboseErrorsFixed } from "./verbose-errors/fixed.ts";
import { naive as verboseErrorsNaive } from "./verbose-errors/naive.ts";
import { vulnerable as verboseErrorsVulnerable } from "./verbose-errors/vulnerable.ts";
import { fixed as corsFixed } from "./cors-reflect-origin/fixed.ts";
import { naive as corsNaive } from "./cors-reflect-origin/naive.ts";
import { vulnerable as corsVulnerable } from "./cors-reflect-origin/vulnerable.ts";
import { fixed as clickjackingFixed } from "./clickjacking/fixed.ts";
import { naive as clickjackingNaive } from "./clickjacking/naive.ts";
import { vulnerable as clickjackingVulnerable } from "./clickjacking/vulnerable.ts";
import { fixed as resetHostFixed } from "./reset-host-poisoning/fixed.ts";
import { naive as resetHostNaive } from "./reset-host-poisoning/naive.ts";
import { vulnerable as resetHostVulnerable } from "./reset-host-poisoning/vulnerable.ts";
import { loggedPortal } from "./secrets-in-logs/logger.ts";
import { requestLine as logVulnerable } from "./secrets-in-logs/vulnerable.ts";
import { requestLine as logNaive } from "./secrets-in-logs/naive.ts";
import { requestLine as logFixed } from "./secrets-in-logs/fixed.ts";
import { reportsRouter } from "./fail-open-authorization/reports.ts";
import { mayOpenReports as failOpenVulnerable } from "./fail-open-authorization/vulnerable.ts";
import { mayOpenReports as failOpenNaive } from "./fail-open-authorization/naive.ts";
import { mayOpenReports as failOpenFixed } from "./fail-open-authorization/fixed.ts";
import { smsRouter } from "./sms-cost-amplification/sms.ts";
import { policy as smsVulnerable } from "./sms-cost-amplification/vulnerable.ts";
import { policy as smsNaive } from "./sms-cost-amplification/naive.ts";
import { policy as smsFixed } from "./sms-cost-amplification/fixed.ts";
import { apiRouter } from "./shadow-api-version/api.ts";
import { mountV1 as shadowVulnerable } from "./shadow-api-version/vulnerable.ts";
import { mountV1 as shadowNaive } from "./shadow-api-version/naive.ts";
import { mountV1 as shadowFixed } from "./shadow-api-version/fixed.ts";
import { SYSTEM_PROMPT_SECRET_VARIANTS } from "./system-prompt-secret/index.ts";
import { CHAT_REPLY_XSS_VARIANTS } from "./chat-reply-xss/index.ts";
import { SUPPORT_AGENT_REFUND_VARIANTS } from "./support-agent-refund/index.ts";

export interface PortalDeps {
  /** The portal's own role: reads its tables, changes password hashes, keeps reset codes. */
  db: pg.Pool;
  trace: Tracer;
  variant: string;
  mode: Mode;
}
export type ModeFactory = (deps: PortalDeps) => Router;

/**
 * The portal's lesson variants (the A01 lessons, then A07's, then A05's, then A10's: ssrf/, then A02's, then A06's:
 * lodash-pollution runs each mode in a child process of its own and mounts a proxy to it; imagemagick-file-read's
 * thumbnails come from the converter; then A08's: insecure-deserialization's preferences are read by the prefs service,
 * and unsigned-update's devices are what the desktop agent reports; then A04's reset-host-poisoning, A07's reset pages
 * with a strong token and the mode's link origin; then A09's secrets-in-logs, the same reset pages behind the mode's
 * request log; then A10:2025's fail-open-authorization, the back office's Regional reports behind the mode's answer to
 * a policy check that throws; then API4:2023's sms-cost-amplification, sign-in codes texted through Fjordtext behind the
 * mode's limit; then API9:2023's shadow-api-version, the customer API v2 beside whatever of the retired v1 the mode
 * still mounts; then LLM07:2025's system-prompt-secret, Fjord the help chat with the mode's system prompt, and the
 * Offers page with the mode's check of a staff discount code; then LLM05:2025's chat-reply-xss, the same Fjord with the
 * back office's Chat review, which shows each reply through the mode's render; then LLM06:2025's support-agent-refund,
 * Contact support, where a model with tools handles the message, and refund_invoice does what the mode allows).
 * sqli-time-blind and sqli-stacked-rce are paused (docs/backlog.md) and come back here with their lessons. The plain
 * portal is mounted at /app.
 */
export const VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "idor-invoice-id": { vulnerable: idorIdVulnerable, naive: idorIdNaive, fixed: idorIdFixed },
  "idor-uuid-leak": { vulnerable: idorUuidVulnerable, naive: idorUuidNaive, fixed: idorUuidFixed },
  "horizontal-password": { vulnerable: horizontalVulnerable, naive: horizontalNaive, fixed: horizontalFixed },
  "vertical-admin-api": { vulnerable: verticalVulnerable, naive: verticalNaive, fixed: verticalFixed },
  "missing-function-check": { vulnerable: missingFunctionVulnerable, naive: missingFunctionNaive, fixed: missingFunctionFixed },
  "forced-browsing": { vulnerable: forcedVulnerable, naive: forcedNaive, fixed: forcedFixed },
  "mass-assignment": { vulnerable: massVulnerable, naive: massNaive, fixed: massFixed },
  "csrf-get": { vulnerable: csrfGetVulnerable, naive: csrfGetNaive, fixed: csrfGetFixed },
  "csrf-auto-post": { vulnerable: csrfAutoPostVulnerable, naive: csrfAutoPostNaive, fixed: csrfAutoPostFixed },
  "csrf-token-unchecked": { vulnerable: csrfTokenVulnerable, naive: csrfTokenNaive, fixed: csrfTokenFixed },
  "open-redirect": { vulnerable: openRedirectVulnerable, naive: openRedirectNaive, fixed: openRedirectFixed },
  "credential-stuffing": { vulnerable: stuffingVulnerable, naive: stuffingNaive, fixed: stuffingFixed },
  "user-enum-messages": { vulnerable: enumMessagesVulnerable, naive: enumMessagesNaive, fixed: enumMessagesFixed },
  "user-enum-timing": { vulnerable: enumTimingVulnerable, naive: enumTimingNaive, fixed: enumTimingFixed },
  "session-logout": { vulnerable: logoutVulnerable, naive: logoutNaive, fixed: logoutFixed },
  "session-id-in-url": { vulnerable: sidUrlVulnerable, naive: sidUrlNaive, fixed: sidUrlFixed },
  "predictable-reset-token": { vulnerable: resetTokenVulnerable, naive: resetTokenNaive, fixed: resetTokenFixed },
  "mfa-code-brute-force": { vulnerable: mfaBruteVulnerable, naive: mfaBruteNaive, fixed: mfaBruteFixed },
  "mfa-step-skipped": { vulnerable: mfaSkipVulnerable, naive: mfaSkipNaive, fixed: mfaSkipFixed },
  "verbose-errors": { vulnerable: verboseErrorsVulnerable, naive: verboseErrorsNaive, fixed: verboseErrorsFixed },
  "cors-reflect-origin": { vulnerable: corsVulnerable, naive: corsNaive, fixed: corsFixed },
  clickjacking: { vulnerable: clickjackingVulnerable, naive: clickjackingNaive, fixed: clickjackingFixed },
  ...A10_VARIANTS,
  ...A02_VARIANTS,
  ...LODASH_VARIANTS,
  ...IMAGEMAGICK_VARIANTS,
  ...DESERIALIZATION_VARIANTS,
  ...UPDATE_VARIANTS,
  "reset-host-poisoning": { vulnerable: resetHostVulnerable, naive: resetHostNaive, fixed: resetHostFixed },
  "secrets-in-logs": { vulnerable: loggedPortal(logVulnerable), naive: loggedPortal(logNaive), fixed: loggedPortal(logFixed) },
  "fail-open-authorization": {
    vulnerable: (deps) => reportsRouter(deps, failOpenVulnerable),
    naive: (deps) => reportsRouter(deps, failOpenNaive),
    fixed: (deps) => reportsRouter(deps, failOpenFixed),
  },
  "sms-cost-amplification": {
    vulnerable: (deps) => smsRouter(deps, smsVulnerable),
    naive: (deps) => smsRouter(deps, smsNaive),
    fixed: (deps) => smsRouter(deps, smsFixed),
  },
  "shadow-api-version": {
    vulnerable: (deps) => apiRouter(deps, shadowVulnerable),
    naive: (deps) => apiRouter(deps, shadowNaive),
    fixed: (deps) => apiRouter(deps, shadowFixed),
  },
  ...SYSTEM_PROMPT_SECRET_VARIANTS,
  ...CHAT_REPLY_XSS_VARIANTS,
  ...SUPPORT_AGENT_REFUND_VARIANTS,
};
