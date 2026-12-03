// The product page of A06 jquery-xss, the same in every mode: the page, its reviews API, the review form and its
// sign-in. Ordinary, safe code (constant SQL with bound parameters, escaped views, an allowlist on every review).
// The reviews are drawn in the browser by /static/a06/reviews.js; the one thing a mode decides is which jQuery the
// page loads (`VendorScript`, in the mode files). Reviews are per mode (R17: scope = 'jquery-xss/<mode>'), in the schema
// nordvik_a06 (targets/shop/db/init.sql).
import type { Request, Response, Router } from "express";
import type { ResultSetHeader } from "mysql2/promise";
import { createStorefront } from "../../storefront.ts";
import { FIELD_SECRET, FIELD_USER, QUIET, html, noticePage, sek, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ModeFactory, ShopDeps } from "../index.ts";
import { MAX_REVIEW, validateReview } from "./validate.ts";

/** A third-party script the page loads: its file under /static/vendor/ and its Subresource Integrity value. */
export interface VendorScript {
  src: string;
  integrity: string;
}

/** The products with a page of their own here: the address's name and the product's row. */
const PRODUCTS: Readonly<Record<string, number>> = { "wool-blanket": 2 };
const PRODUCT_SQL = "SELECT id, name, price_sek FROM products WHERE id = ?";
const REVIEWS_SQL = "SELECT id, author, body FROM nordvik_a06.a06_reviews WHERE scope = ? AND product = ? ORDER BY id DESC LIMIT 3";
const INSERT_SQL = "INSERT INTO nordvik_a06.a06_reviews (scope, product, author, body) VALUES (?, ?, ?, ?)";
/** The most posted (non-seed) reviews a mode keeps: the lab's bound on its table, the newest always kept. */
export const REVIEWS_KEPT = 50;
// MySQL cannot read the table it deletes from in a subquery, so the ids to keep go through a derived table.
const TRIM_SQL = `DELETE FROM nordvik_a06.a06_reviews WHERE scope = ? AND seed = FALSE AND id NOT IN (SELECT id FROM (SELECT id FROM nordvik_a06.a06_reviews WHERE scope = ? AND seed = FALSE ORDER BY id DESC LIMIT ${REVIEWS_KEPT}) AS keep)`;
const EMPTY = "Please write a review.";

type Product = { id: number; name: string; price_sek: number };

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

/** The page: name, price, the list reviews.js fills, and the review form (or, signed out, its sign-in). */
function productPage(nav: ShopNav, slug: string, product: Product, jquery: VendorScript, message?: string): string {
  const form = nav.user
    ? html`<form method="post" action="${nav.base}/products/${slug}/reviews" class="review-form" autocomplete="off">
<label>Your review (bold, italics and pictures allowed)<input name="body" maxlength="${MAX_REVIEW}" ${QUIET} required></label>
<button type="submit">Post</button>
</form>`
    : html`<form method="post" action="${nav.base}/login" class="review-form" autocomplete="off">
<label>Customer name<input name="${FIELD_USER}" ${QUIET} required></label>
<label>Password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Sign in to review</button>
</form>`;
  return storefront(
    product.name,
    nav,
    html`<div class="head-row"><h1>${product.name}</h1><p class="price">${sek(product.price_sek)}</p></div>
<p class="stock">In stock, ships in 2–3 days</p>
<ul class="reviews" data-src="${nav.base}/api/reviews?product=${slug}"></ul>
${message ? html`<p class="alert" role="alert">${message}</p>` : ""}
${form}
<script src="${jquery.src}" integrity="${jquery.integrity}" crossorigin="anonymous" defer></script>
<script src="/static/a06/reviews.js" defer></script>`,
  );
}

export function jqueryShop(deps: ShopDeps, jquery: VendorScript): Router {
  const sf = createStorefront(deps, { landing: "products/wool-blanket" });
  const scope = `${deps.variant}/${deps.mode}`;
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  const userOf = (req: Request) => sf.nav(req).user;

  const product = async (slug: string): Promise<Product | undefined> => {
    const id = Object.hasOwn(PRODUCTS, slug) ? PRODUCTS[slug] : undefined;
    if (id === undefined) return undefined;
    const [rows] = await deps.db.execute(PRODUCT_SQL, [id]);
    return (rows as Product[])[0];
  };
  const notFound = (req: Request, res: Response) => res.status(404).type("html").send(noticePage(sf.nav(req), "Not found", "We could not find that product."));
  const send = (req: Request, res: Response, status: number, slug: string, p: Product, message?: string) =>
    res.status(status).type("html").setHeader("cache-control", "no-store").send(productPage(sf.nav(req), slug, p, jquery, message));

  // The brand and Shop links lead to the mode's base: here, the one product page.
  sf.router.get("/", (_req, res) => res.redirect(303, `${sf.base}/products/wool-blanket`));

  sf.router.get("/products/:slug", async (req, res) => {
    const slug = req.params["slug"] ?? "";
    const p = await product(slug);
    if (!p) return void notFound(req, res);
    send(req, res, 200, slug, p);
  });

  sf.router.get("/api/reviews", async (req, res) => {
    const slug = typeof req.query["product"] === "string" ? req.query["product"] : "";
    if (!Object.hasOwn(PRODUCTS, slug)) return void res.status(404).json({ error: "no such product" });
    const [rows] = await deps.db.execute(REVIEWS_SQL, [scope, slug]);
    res.setHeader("cache-control", "no-store");
    res.json((rows as Array<{ id: number; author: string; body: string }>).map((r) => ({ id: r.id, author: r.author, body: r.body })));
  });

  sf.router.post("/products/:slug/reviews", async (req, res) => {
    const slug = req.params["slug"] ?? "";
    const p = await product(slug);
    if (!p) return void notFound(req, res);
    const author = userOf(req);
    // Only a signed-in customer writes reviews; anyone else is sent back to the page and its sign-in.
    if (!author) return void res.redirect(303, `${sf.base}/products/${slug}`);
    const body = field(req, "body");
    if (body.trim() === "") return void send(req, res, 400, slug, p, EMPTY);
    const check = validateReview(body);
    if (!check.ok) {
      note(`reviews: refused a review by ${author}`);
      return void send(req, res, 400, slug, p, check.reason);
    }
    // The insert and the trim are one transaction, so the table never holds more than the bound.
    const conn = await deps.db.getConnection();
    let id: number;
    try {
      await conn.beginTransaction();
      const [result] = await conn.execute<ResultSetHeader>(INSERT_SQL, [scope, slug, author, body]);
      await conn.execute(TRIM_SQL, [scope, scope]);
      await conn.commit();
      id = result.insertId;
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
    note(`reviews: stored review ${id} by ${author}`);
    res.redirect(303, `${sf.base}/products/${slug}`);
  });
  return sf.router;
}

/** A mode's router: the shared page on that mode's jQuery. */
export const withJquery =
  (jquery: VendorScript): ModeFactory =>
  (deps) =>
    jqueryShop(deps, jquery);
