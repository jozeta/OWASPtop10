// The portal's client for Fjordtext SMS, the paid SMS provider at api.fjordtext.example (on the vendor stand-in, which
// it reaches at SMS_URL, its literal address, naming the provider in the Host header). Safe plumbing, the same in every
// mode: Nordvik's API key, a 2 s bound on each call and 16 KiB on each answer. Its 201 is the receipt the portal
// records (texted_at), and the back office bills from those receipts (Ruling CR-1).
import http from "node:http";
import type { Mode } from "../../../../../packages/trace/src/types.ts";

export const SMS_HOST = "api.fjordtext.example";
/** Nordvik's API key at Fjordtext (a fake lab value). */
export const SMS_KEY = "DEMO-FJORDTEXT-KEY-NOT-REAL"; // secret-scan:allow
/** Fjordtext's price for one text, in öre (its price list: 0.89 SEK). */
export const PRICE_ORE = 89;
const TIMEOUT_MS = 2_000;
const MAX_ANSWER = 16 * 1024;

export interface SmsProvider {
  /** Texts `text` to `to`: sent (and billed), refused by the provider (its limit, a bad request), or down. */
  send(mode: Mode, to: string, text: string): Promise<"sent" | "refused" | "down">;
}

/** 22250 öre → "222.50 SEK"; thousands with a space, as `sek()` writes them. */
export function sekOre(ore: number): string {
  const whole = Math.max(0, Math.trunc(ore));
  const kronor = new Intl.NumberFormat("en-GB").format(Math.floor(whole / 100)).replace(/,/g, " ");
  return `${kronor}.${String(whole % 100).padStart(2, "0")} SEK`;
}

/** One call to the provider: its status and body, or undefined when it didn't answer in time (or at all). */
function call(base: URL, method: "POST", path: string, body: string): Promise<{ status: number; text: string } | undefined> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: { status: number; text: string } | undefined) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const req = http.request(
      {
        host: base.hostname,
        port: base.port || 80,
        method,
        path,
        headers: {
          host: SMS_HOST,
          authorization: `Bearer ${SMS_KEY}`,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_ANSWER) {
            req.destroy();
            finish(undefined);
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => finish({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", () => finish(undefined));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(undefined);
    }, TIMEOUT_MS);
    req.on("error", () => finish(undefined));
    req.end(body);
  });
}

/** Fjordtext at `url` (SMS_URL); without one, every send is "down". */
export function smsProvider(url: string | undefined): SmsProvider {
  const base = url ? new URL(url) : undefined;
  return {
    async send(mode, to, text) {
      if (!base) return "down";
      const answer = await call(base, "POST", `/v1/${mode}/messages`, JSON.stringify({ to, text }));
      if (!answer || answer.status >= 500) return "down";
      return answer.status === 201 ? "sent" : "refused";
    },
  };
}
