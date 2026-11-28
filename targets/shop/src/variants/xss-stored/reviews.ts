import type { Router } from "express";
import { createStorefront } from "../../storefront.ts";
import { Safe, noticePage, productPage } from "../../views.ts";
import type { ProductDetail } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** How a mode writes one review into the page: the only place the modes differ besides the limit and the CSP. */
export type RenderReview = (r: { nickname: string; body: string; stars: number; when: string }) => Safe;

export interface ReviewOptions {
  /** A Content-Security-Policy for every page of this mode. */
  csp?: string;
  /** The longest nickname the server accepts; when unset only the column's 255 characters are enforced. */
  maxNickname?: number;
}

const PRODUCT_SQL = "SELECT id, name, price_sek, description FROM products WHERE id = ?";
const REVIEWS_SQL = "SELECT nickname, body, stars, created_at FROM reviews WHERE product_id = ? ORDER BY created_at DESC, id DESC LIMIT 2";
const INSERT_SQL = "INSERT INTO reviews (product_id, nickname, body, stars) VALUES (?, ?, ?, ?)";
const REVIEWS_SHOWN = 2;
/** The reviews.nickname column is VARCHAR(255): a longer value is refused, in every mode (input hygiene, not the flaw). */
const NICKNAME_COLUMN = 255;
const ID = /^\d{1,4}$/;

const text = (body: unknown, name: string): string => {
  const v = (body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * The product page with its reviews, and the form that posts one. The product and the reviews are
 * read, and a review is stored, with bound SQL in every mode; the modes differ only in how a review
 * is written into the page (`render`), whether the server checks the nickname's length, and the CSP.
 */
export function reviewsRouter(deps: ShopDeps, render: RenderReview, opts: ReviewOptions = {}): Router {
  const sf = createStorefront(deps, opts.csp !== undefined ? { csp: opts.csp } : {});
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  const show = async (req: Parameters<typeof sf.nav>[0], id: string, status: number, message?: string) => {
    const [products] = await deps.db.execute(PRODUCT_SQL, [Number(id)]);
    const product = (products as ProductDetail[])[0];
    if (!product) return { status: 404, body: noticePage(sf.nav(req), "Not found", "We could not find that product.") };
    const [rows] = await deps.db.execute(REVIEWS_SQL, [Number(id)]);
    const reviews = (rows as Array<{ nickname: string; body: string; stars: number; created_at: Date }>)
      .slice(0, REVIEWS_SHOWN)
      .map((r) => render({ nickname: r.nickname, body: r.body, stars: r.stars, when: day(r.created_at) }));
    return { status, body: productPage(sf.nav(req), product, reviews, message) };
  };

  sf.router.get("/product/:id", async (req, res) => {
    const id = req.params["id"] ?? "";
    if (!ID.test(id)) {
      res.status(404).type("html").send(noticePage(sf.nav(req), "Not found", "We could not find that product."));
      return;
    }
    const r = await show(req, id, 200);
    res.status(r.status).type("html").setHeader("cache-control", "no-store").send(r.body);
  });

  sf.router.post("/product/:id/reviews", async (req, res) => {
    const id = req.params["id"] ?? "";
    if (!ID.test(id)) {
      res.status(404).type("html").send(noticePage(sf.nav(req), "Not found", "We could not find that product."));
      return;
    }
    const nickname = text(req.body, "nickname");
    const body = text(req.body, "review");
    const stars = /^[1-5]$/.test(text(req.body, "stars")) ? Number(text(req.body, "stars")) : 0;
    const problem =
      stars === 0
        ? "Choose 1 to 5 stars."
        : body.length < 1 || body.length > 500
          ? "A review needs 1 to 500 characters."
          : nickname.length < 1
            ? "Please enter a nickname."
            : nickname.length > (opts.maxNickname ?? NICKNAME_COLUMN)
              ? `Nicknames can have at most ${opts.maxNickname ?? NICKNAME_COLUMN} characters.`
              : undefined;
    if (problem) {
      const r = await show(req, id, 400, problem);
      res.status(r.status === 404 ? 404 : 400).type("html").send(r.body);
      return;
    }
    const [products] = await deps.db.execute(PRODUCT_SQL, [Number(id)]);
    if ((products as unknown[]).length === 0) {
      res.status(404).type("html").send(noticePage(sf.nav(req), "Not found", "We could not find that product."));
      return;
    }
    await deps.db.execute(INSERT_SQL, [Number(id), nickname, body, stars]);
    note(`review stored: ${nickname}: ${body}`);
    res.redirect(303, `${sf.base}/product/${id}`);
  });
  return sf.router;
}
