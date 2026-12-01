// A05 public-bucket: Nordvik's CDN in front of the shop's assets bucket, and the storefront whose product cards
// use it. Ordinary, safe code, the same in every mode: what the bucket answers anyone is decided by the bucket's
// own policy (targets/services/src/variants/public-bucket/<mode>.ts), as with a CDN in front of a cloud bucket.
// The CDN asks the bucket without a signature, forwards no query string, cookie or other request header, accepts
// only plain object keys, and marks every answer as its own: a document it serves can run no script.
import { randomBytes } from "node:crypto";
import type { Request, Response, Router } from "express";
import type { Product } from "../views.ts";
import { createStorefront } from "../storefront.ts";
import { presenterOrigin, productCards, productsPage } from "../views.ts";
import type { ProductImage } from "../views.ts";
import type { ShopDeps } from "../variants/index.ts";

/** Product id → its picture in the bucket, `products/<name>.svg`. Products without an entry show none. */
export const PRODUCT_IMAGES: Readonly<Record<number, string>> = { 1: "birch-cutting-board", 2: "wool-blanket", 5: "lingonberry-jam" };

/** An object key the CDN passes on: plain characters, at most 200, no `..` and no `//`. */
const KEY = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
export const plainKey = (key: string): boolean => KEY.test(key) && !key.includes("..") && !key.includes("//");

const TIMEOUT_MS = 3000;
const MAX_BODY = 1024 * 1024;
/**
 * The bucket's answers are files, not pages: nothing in them runs, and only the presenter may frame them. An
 * object (an SVG label) is also sandboxed. An XML answer (a listing, an error) is not: the browser's own XML viewer,
 * which draws it as a readable tree in a top-level tab, does not run in a sandboxed document and needs inline
 * styles; `default-src 'none'` still keeps any script in it from running.
 */
export const CDN_CSP = `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors ${presenterOrigin}`;
export const CDN_OBJECT_CSP = `default-src 'none'; sandbox; frame-ancestors ${presenterOrigin}`;
const isXml = (type: string): boolean => /^application\/xml\s*(;|$)/i.test(type);
const PASSED = ["content-type", "etag", "last-modified"] as const;

const bucketOf = (deps: ShopDeps): string => `nordvik-shop-assets-${deps.mode}`;

/** The storage endpoint (`STORAGE_URL`, `http://<host>:<port>`), or undefined when it is missing or not that. */
function storageUrl(): string | undefined {
  const raw = process.env["STORAGE_URL"] ?? "";
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" || u.pathname !== "/" || u.search !== "" || u.username !== "" || u.password !== "") return undefined;
    return u.origin;
  } catch {
    return undefined;
  }
}

function cdnHeaders(res: Response, type: string): void {
  res.setHeader("Content-Security-Policy", isXml(type) ? CDN_CSP : CDN_OBJECT_CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("x-cache", "Miss from cdn");
  res.setHeader("via", "1.1 cdn.nordvik-cloud.example");
}

/** The CDN's own error document (S3's element names, so a client reads it like the bucket's). */
function cdnError(res: Response, status: number, code: string, message: string): void {
  cdnHeaders(res, "application/xml");
  const requestId = randomBytes(8).toString("hex").toUpperCase();
  res.status(status).type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${message}</Message><RequestId>${requestId}</RequestId></Error>`);
}

/** Reads at most MAX_BODY bytes; undefined when the body is larger. */
async function readCapped(body: ReadableStream<Uint8Array> | null): Promise<Buffer | undefined> {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** What the trace shows of the bucket's answer: the listing's key count, an error's code, or an object's type. */
function summary(status: number, type: string, body: Buffer): string {
  const text = type.startsWith("application/xml") ? body.toString("utf8") : "";
  if (/<ListBucketResult[\s>]/.test(text)) return `${status} ListBucketResult (${(text.match(/<Key>/g) ?? []).length} keys)`;
  const code = /<Error><Code>([A-Za-z]{1,40})<\/Code>/.exec(text)?.[1];
  if (code) return `${status} ${code}`;
  return `${status} ${type.split(";")[0] || "no content type"}`;
}

/** `assets/<key>` → `<STORAGE_URL>/<bucket>/<key>`, and `assets/` → the bucket's listing (ListObjects v1). */
async function serveAsset(deps: ShopDeps, key: string, res: Response): Promise<void> {
  if (key !== "" && !plainKey(key)) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "fetch", detail: "cdn: refused a key that is not plain (400 InvalidRequest)" });
    cdnError(res, 400, "InvalidRequest", "The object key is not valid.");
    return;
  }
  const origin = storageUrl();
  if (!origin) {
    cdnError(res, 502, "BadGateway", "The origin is not configured.");
    return;
  }
  const path = `/${bucketOf(deps)}/${key}`;
  let upstream: globalThis.Response;
  let body: Buffer | undefined;
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    upstream = await fetch(`${origin}${path}`, { redirect: "manual", signal });
    body = await readCapped(upstream.body);
  } catch (err) {
    const timedOut = (err as Error).name === "TimeoutError" || (err as Error).name === "AbortError";
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "fetch", detail: `cdn: GET ${path} → ${timedOut ? "timed out" : "failed"}` });
    if (timedOut) cdnError(res, 504, "GatewayTimeout", "The origin did not answer in time.");
    else cdnError(res, 502, "BadGateway", "The origin could not be reached.");
    return;
  }
  if (body === undefined) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "fetch", detail: `cdn: GET ${path} → too large` });
    cdnError(res, 502, "BadGateway", "The origin's answer is too large.");
    return;
  }
  const type = upstream.headers.get("content-type") ?? "";
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "fetch", detail: `cdn: GET ${path} → ${summary(upstream.status, type, body)}` });
  cdnHeaders(res, type);
  for (const h of PASSED) {
    const v = upstream.headers.get(h);
    if (v !== null) res.setHeader(h, v);
  }
  res.status(upstream.status).end(body);
}

/** The shop with its product pictures from the assets bucket, the products page and the CDN at `assets/`. */
export function cdnStorefront(deps: ShopDeps): Router {
  const base = `/v/${deps.variant}/${deps.mode}`;
  const productImage: ProductImage = (p) => {
    const name = typeof p.id === "number" ? PRODUCT_IMAGES[p.id] : undefined;
    return name ? `${base}/assets/products/${name}.svg` : undefined;
  };
  const sf = createStorefront(deps, {
    links: [{ href: "/products", label: "Products" }],
    productImage,
    extend(router) {
      router.use((req: Request, res: Response, next) => {
        // req.path is the raw path under the mode: `..`, `//` and percent escapes arrive as sent.
        if ((req.method !== "GET" && req.method !== "HEAD") || !req.path.startsWith("/assets/")) {
          next();
          return;
        }
        serveAsset(deps, req.path.slice("/assets/".length), res).catch(next);
      });
      router.get("/products", async (req, res) => {
        const [cats] = await deps.db.query("SELECT id, name FROM categories ORDER BY id");
        const raw = req.query["category"];
        const category = typeof raw === "string" && /^[1-9][0-9]{0,2}$/.test(raw) ? Number(raw) : undefined;
        const [rows] =
          category === undefined
            ? await deps.db.query("SELECT id, name, price_sek, description FROM products ORDER BY id")
            : await deps.db.execute("SELECT id, name, price_sek, description FROM products WHERE category_id = ? ORDER BY id", [category]);
        const products = rows as Product[];
        const content = products.length === 0 ? "No products in this category." : productCards(products, productImage);
        res.type("html").setHeader("cache-control", "no-store");
        res.send(productsPage(sf.nav(req), cats as Array<{ id: number; name: string }>, category === undefined ? "" : String(category), content));
      });
    },
  });
  return sf.router;
}
