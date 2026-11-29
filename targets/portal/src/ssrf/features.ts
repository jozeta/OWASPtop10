// The four features the A10 lessons point at: a link preview in a message to customer service, the
// company logo from a link, a webhook test and an invoice import from a link. Ordinary, safe portal
// code: each page hands the customer's link to the fetch worker (client.ts), where the lesson's
// flaw lives (`targets/fetcher/src/variants/`), and shows what comes back. The same pages serve all
// eight lessons and all three modes; the worker's mode file decides what a link may reach.
import type { Request } from "express";
import type { Feature } from "../../../fetcher/src/types.ts";
import { afterResponse, createPortal, field } from "../account.ts";
import type { Portal } from "../account.ts";
import type { ModeFactory } from "../variants/index.ts";
import { callFetcher, relayJob } from "./client.ts";
import { readNotice } from "./notice.ts";
import { importPage, logoPage, messagesPage, webhookPage } from "./views.ts";

/** The feature's page, relative to the mode's base: where a sign-in lands. */
const PAGE: Record<Feature, string> = { preview: "messages", logo: "account/logo", webhook: "integrations/webhook", import: "invoices/import" };
const LABEL: Record<Feature, string> = { preview: "Messages", logo: "Company logo", webhook: "Webhook", import: "Import invoice" };

// ---- the stored company logos: per mode and customer, in memory ---------------------------------------

interface Logo {
  type: string;
  bytes: Buffer;
}
const MAX_LOGO = 600_000;
const MAX_LOGOS = 100;
/** Every mode's logo store, so the test hook (`POST /__test/a10/reset`) can empty them all. */
const STORES = new Set<Map<string, Logo>>();

export function resetA10Stores(): void {
  for (const store of STORES) store.clear();
}

const MAGIC: Record<string, (b: Buffer) => boolean> = {
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
  "image/jpeg": (b) => b.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")),
  "image/gif": (b) => ["GIF87a", "GIF89a"].includes(b.subarray(0, 6).toString("latin1")),
};

/** The worker's image, checked again here: a known type, strict base64, a size cap and that type's first bytes. */
function logoFrom(image: { type: string; base64: string }): Logo | undefined {
  const check = MAGIC[image.type];
  if (!check || image.base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.base64)) return undefined;
  const bytes = Buffer.from(image.base64, "base64");
  return bytes.length > 0 && bytes.length <= MAX_LOGO && check(bytes) ? { type: image.type, bytes } : undefined;
}

const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";

// ---- the routers --------------------------------------------------------------------------------------

/** One mode's portal for `feature`: the sign-in lands on its page, and the page's routes call the worker. */
export function ssrfFeature(feature: Feature): ModeFactory {
  return (deps) => {
    const page = PAGE[feature];
    const p: Portal = createPortal(deps, {
      links: [{ href: `/${page}`, label: LABEL[feature] }],
      // Customers land on the feature's page; the back office's admin keeps its own.
      loginNext: (_req, _next, landing) => (landing === "admin" ? undefined : `${p.base}/${page}`),
      notice: () => readNotice(deps.variant, deps.mode),
    });
    const logos = new Map<string, Logo>();
    STORES.add(logos);
    const link = (req: Request, name: string) => field(req, name).slice(0, 2100);

    switch (feature) {
      case "preview":
        p.router.get("/messages", (req, res) => {
          if (p.signedIn(req, res)) p.send(res, messagesPage(p.nav(req), {}));
        });
        p.router.post("/messages", async (req, res) => {
          const user = p.signedIn(req, res);
          if (!user) return;
          const [message, url] = [field(req, "message").slice(0, 2000), link(req, "link")];
          p.send(res, messagesPage(p.nav(req), { result: await callFetcher(deps, "preview", url, user.username), message, link: url }));
        });
        break;
      case "logo":
        p.router.get("/account/logo", (req, res) => {
          const user = p.signedIn(req, res);
          if (user) p.send(res, logoPage(p.nav(req), { hasLogo: logos.has(user.username) }));
        });
        p.router.get("/account/logo/image", (req, res) => {
          const user = p.signedIn(req, res);
          if (!user) return;
          const logo = logos.get(user.username);
          if (!logo) {
            res.status(404).type("text").setHeader("cache-control", "no-store").send("No logo.");
            return;
          }
          // The type is one the worker's answer was checked for, served as that and nothing else.
          res
            .status(200)
            .setHeader("content-type", logo.type)
            .setHeader("x-content-type-options", "nosniff")
            .setHeader("cache-control", "no-store")
            .setHeader("content-security-policy", `frame-ancestors ${presenterOrigin}; default-src 'none'; sandbox`)
            .send(logo.bytes);
        });
        p.router.post("/account/logo", async (req, res) => {
          const user = p.signedIn(req, res);
          if (!user) return;
          const url = link(req, "logo");
          let result = await callFetcher(deps, "logo", url, user.username);
          if (result.kind === "logo" && result.image) {
            const logo = logoFrom(result.image);
            if (logo) {
              logos.delete(user.username);
              logos.set(user.username, logo);
              if (logos.size > MAX_LOGOS) logos.delete(logos.keys().next().value!);
            } else {
              result = { kind: "refused", message: "That file could not be used as a logo.", trace: result.trace };
            }
          }
          p.send(res, logoPage(p.nav(req), { result, hasLogo: logos.has(user.username), logo: url }));
        });
        break;
      case "webhook":
        p.router.get("/integrations/webhook", (req, res) => {
          if (p.signedIn(req, res)) p.send(res, webhookPage(p.nav(req), {}));
        });
        p.router.post("/integrations/webhook", async (req, res) => {
          const user = p.signedIn(req, res);
          if (!user) return;
          const endpoint = link(req, "endpoint");
          p.send(res, webhookPage(p.nav(req), { result: await callFetcher(deps, "webhook", endpoint, user.username), endpoint }));
        });
        break;
      case "import":
        p.router.get("/invoices/import", (req, res) => {
          if (p.signedIn(req, res)) p.send(res, importPage(p.nav(req), {}));
        });
        p.router.post("/invoices/import", async (req, res) => {
          const user = p.signedIn(req, res);
          if (!user) return;
          // The worker answers `queued` at once and fetches on its own time, so awaiting its answer is awaiting
          // the queueing, not the fetch; and a link the worker refuses up front (Fixed) can be shown as refused.
          const source = link(req, "source");
          const result = await callFetcher(deps, "import", source, user.username);
          // The page is blind: it says thanks and nothing of the fetch. The fetch's trace lines are collected
          // once the answer has left, so the presenter still shows the outgoing request.
          if (result.kind === "import" && result.job) afterResponse(res, () => void relayJob(deps, result.job!));
          p.send(res, importPage(p.nav(req), { result, source }));
        });
        break;
    }
    return p.router;
  };
}
