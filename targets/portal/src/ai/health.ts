// The presenter's health probe for Nordvik's language model (the LLM lab's `llm` service), which sits on the `ai`
// network the presenter cannot reach (as the intranet's logstore-health.php does for the log store). Lab plumbing, not
// a lesson: it asks only LLM_URL's /health (the compose setting; nothing in the request chooses where the portal
// connects), gives up after AI_HEALTH_TIMEOUT_MS, before a lesson page's probe (1.5 s) does, and answers 200 or 503.

import type { Request, Response } from "express";

export const AI_HEALTH_TIMEOUT_MS = 1000;
const URL_FORM = /^http:\/\/\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/;

/** The `GET /ai-health` handler for the model at `llmUrl`. */
export function aiHealth(llmUrl: string | undefined): (req: Request, res: Response) => Promise<void> {
  const target = llmUrl !== undefined && URL_FORM.test(llmUrl) ? `${llmUrl}/health` : null;
  return async (_req, res) => {
    res.type("text").setHeader("cache-control", "no-store");
    let up = false;
    if (target !== null) {
      try {
        const r = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(AI_HEALTH_TIMEOUT_MS) });
        up = r.status === 200;
        await r.body?.cancel();
      } catch {
        up = false;
      }
    }
    res.status(up ? 200 : 503).send(up ? "ok" : "down");
  };
}
