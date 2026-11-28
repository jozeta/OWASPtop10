// The portal's outgoing mail: a JSON POST to the mail catcher (Fjordpost Mail, MAIL_URL), which takes
// mail from the portal's address only. Ordinary, safe code. The mail service trusts whatever the
// portal sends, so callers pass a `to` read from the customer's stored email, never from a request:
// the portal must not become a relay.
import type { TraceContext } from "./trace.ts";

export const MAIL_FROM = "Nordvik <no-reply@nordvik.example>";

/**
 * Sends one message and waits (up to a second) for the mail service to take it, so a lesson's next
 * step finds it in the mailbox. Never throws or rejects: a failure is a trace note, and the page goes
 * on. Callers fire it after the answer (`void sendMail(…)`), where a rejection would be unhandled.
 */
export async function sendMail(ctx: TraceContext, m: { to: string; subject: string; text: string }): Promise<void> {
  const note = (detail: string) => {
    try {
      ctx.trace({ variant: ctx.variant, mode: ctx.mode, kind: "note", detail });
    } catch {
      // The tracer is fire-and-forget and never throws; should one ever do, the mail outcome is lost, not the process.
    }
  };
  try {
    const url = process.env["MAIL_URL"];
    if (!url) throw new Error("MAIL_URL is not set");
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: MAIL_FROM, to: m.to, subject: m.subject, text: m.text }),
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) throw new Error(`the mail service answered ${res.status}`);
    note(`mail to ${m.to}: ${m.subject}`);
  } catch (err) {
    note(`mail to ${m.to} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
