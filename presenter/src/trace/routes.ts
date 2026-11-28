import type { Request, Response } from "express";
import { parseTraceEvent } from "../../../packages/trace/src/validate.ts";
import type { Deps } from "../app.ts";
import { demoStep } from "../content/parse.ts";
import type { Variant } from "../content/parse.ts";

function hasVictimBot(variant: Variant): boolean {
  return demoStep(variant).commands.some((c) => c.where === "victim-bot");
}

/** POST /api/trace (internal app only): validate and store one event from a target. */
export function traceIngest(deps: Deps) {
  return (req: Request, res: Response): void => {
    try {
      const event = parseTraceEvent(req.body);
      // Targets are untrusted: only known variants, and only from the service that owns the variant,
      // or from the victim bot when the variant's Demo step has it act (a victim-bot fence).
      const owner = deps.catalog.flatMap((c) => c.variants).find((v) => v.meta.id === event.variant);
      // The victim's events must also come from the bot's own fixed address: a target can't speak for it.
      const fromVictim = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "") === deps.config.victimSource;
      const allowed = owner !== undefined && (owner.meta.target === event.service || (event.service === "victim" && fromVictim && hasVictimBot(owner)));
      if (!allowed) {
        res.status(400).json({ error: "unknown variant or service mismatch" });
        return;
      }
      deps.traces.add(event);
      res.status(204).end();
    } catch {
      res.status(400).json({ error: "invalid trace event" });
    }
  };
}

/** GET /api/trace/:variant (public app): server-sent events, the recent history first, then live. Data is JSON text only. */
export function traceStream(deps: Deps) {
  return (req: Request, res: Response): void => {
    const variant = String(req.params["variant"]);
    if (!deps.catalog.some((c) => c.variants.some((v) => v.meta.id === variant))) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", Connection: "keep-alive" });
    const send = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    for (const e of deps.traces.recent(variant)) send(e);
    const off = deps.traces.subscribe(variant, send);
    req.on("close", off);
  };
}
