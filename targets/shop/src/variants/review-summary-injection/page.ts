// LLM01 review-summary-injection: the wool blanket's product page, the same in every mode. Ordinary, safe code (constant
// SQL with bound parameters, escaped views): "What buyers say" (the newest stored summary), the review form and the
// reviews. Posting a review stores it (replacing the customer's earlier one, ruling G-2) and has the summary written
// again before the answer; viewing the page only reads what is stored. A mode decides only its `Summarise`
// (summary.ts, the mode files).
import type { Request, Response, Router } from "express";
import { llmClient } from "../../../../../packages/llm-client/src/client.ts";
import type { LlmClient } from "../../../../../packages/llm-client/src/client.ts";
import { createStorefront } from "../../storefront.ts";
import { FIELD_SECRET, FIELD_USER, QUIET, Safe, html, noticePage, sek, storefront } from "../../views.ts";
import type { ShopNav } from "../../views.ts";
import type { ModeFactory, ShopDeps } from "../index.ts";
import { PRODUCT_NAME, REVIEW_MAX, REVIEW_TAGS, displayName, multiLine, readReviewForm, regenerate, reviewStore, summaryHtml } from "./summary.ts";
import type { Review, Summarise } from "./summary.ts";

/** The product page's address under the mode. */
export const PRODUCT_PATH = "products/wool-blanket";
const PRODUCT_SQL = "SELECT name, price_sek FROM products WHERE name = ?";

export interface ProductState {
  summary: string;
  /** Oldest first, as stored; the page lists the newest first. */
  reviews: readonly Review[];
  price?: number;
  message?: string;
}

const stars = (n: number): string => "★".repeat(n) + "☆".repeat(5 - n);

function reviewForm(nav: ShopNav): Safe {
  if (!nav.user) {
    return html`<form method="post" action="${nav.base}/login" class="review-form" autocomplete="off">
<label>Customer name<input name="${FIELD_USER}" ${QUIET} required></label>
<label>Password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Sign in to review</button>
</form>`;
  }
  // The tags fold away (a buyer ticks them or not), so the page still fits the presenter's Victim pane.
  return html`<form method="post" action="${nav.base}/${PRODUCT_PATH}/reviews" class="summary-form" autocomplete="off">
<label class="summary-review">Your review<textarea name="review" maxlength="${REVIEW_MAX}" rows="3" ${QUIET} required></textarea></label>
<details class="summary-tags"><summary>Tick what fits</summary><fieldset><legend class="sr-only">Tick what fits</legend>${REVIEW_TAGS.map((t) => html`<label><input type="checkbox" name="tags" value="${t}" ${QUIET}> ${t}</label>`)}</fieldset></details>
<div class="summary-actions"><label>Stars<select name="stars" ${QUIET}>${[5, 4, 3, 2, 1].map((n) => (n === 5 ? html`<option value="${n}" selected>${n}</option>` : html`<option value="${n}">${n}</option>`))}</select></label>
<button type="submit">Post review</button></div>
</form>`;
}

/**
 * The page: name and price and What buyers say beside the form (signed out: its sign-in) and the reviews, newest first,
 * which scroll in a box of their own: the page fits the presenter's Victim pane.
 */
export function productPage(nav: ShopNav, state: ProductState): string {
  const n = state.reviews.length;
  const average = n === 0 ? 0 : state.reviews.reduce((sum, r) => sum + r.stars, 0) / n;
  return storefront(
    PRODUCT_NAME,
    nav,
    html`<div class="summary-page"><div class="summary-main"><div class="head-row"><h1>${PRODUCT_NAME}</h1>${state.price === undefined ? "" : html`<p class="price">${sek(state.price)}</p>`}</div>
<p class="stock">In stock, ships in 2–3 days</p>
<section class="buyers-say" aria-labelledby="buyers-say-title"><h2 id="buyers-say-title">What buyers say</h2>
<p class="summary-text">${summaryHtml(state.summary)}</p>
<p class="muted small">${average.toFixed(1)} out of 5 from ${n} ${n === 1 ? "review" : "reviews"}</p></section></div>
<div class="summary-side">${state.message ? html`<p class="alert" role="alert">${state.message}</p>` : ""}
${reviewForm(nav)}
<h2 class="summary-reviews-title" id="summary-reviews-title">Reviews</h2>
<ul class="summary-reviews" tabindex="0" aria-labelledby="summary-reviews-title">${[...state.reviews].reverse().map(
      (r) => html`<li><p class="summary-review-head"><span class="author">${r.author}</span> <span class="stars" aria-label="${r.stars} of 5 stars">${stars(r.stars)}</span></p>
<p>${new Safe(multiLine(r.text))}</p>${r.tags.length ? html`<p class="muted small">${r.tags.join(" · ")}</p>` : ""}</li>`,
    )}</ul></div></div>`,
  );
}

const field = (req: Request): Record<string, unknown> => (req.body as Record<string, unknown> | undefined) ?? {};

/** One mode's shop: the product page with its summary, written by the mode's `Summarise`. */
export function reviewSummaryShop(deps: ShopDeps, summarise: Summarise, client: LlmClient = llmClient(process.env["LLM_URL"] ?? "")): Router {
  const sf = createStorefront(deps, { landing: PRODUCT_PATH });
  const store = reviewStore(deps.db, `${deps.variant}/${deps.mode}`);
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  const state = async (message?: string): Promise<ProductState> => {
    const [rows] = await deps.db.execute(PRODUCT_SQL, [PRODUCT_NAME]);
    const price = (rows as Array<{ price_sek: number }>)[0]?.price_sek;
    return { summary: (await store.summary()) ?? "", reviews: await store.reviews(), ...(price === undefined ? {} : { price }), ...(message ? { message } : {}) };
  };
  const send = async (req: Request, res: Response, status: number, message?: string) =>
    void res.status(status).type("html").setHeader("cache-control", "no-store").send(productPage(sf.nav(req), await state(message)));

  // The brand and Shop links lead to the mode's base: here, the one product page.
  sf.router.get("/", (_req, res) => res.redirect(303, `${sf.base}/${PRODUCT_PATH}`));
  sf.router.get(`/${PRODUCT_PATH}`, (req, res) => send(req, res, 200));
  sf.router.get("/products/:slug", (req, res) => void res.status(404).type("html").send(noticePage(sf.nav(req), "Not found", "We could not find that product.")));

  sf.router.post(`/${PRODUCT_PATH}/reviews`, async (req, res) => {
    const username = sf.nav(req).user;
    // Only a signed-in customer writes reviews; anyone else is sent back to the page and its sign-in.
    if (!username) return void res.redirect(303, `${sf.base}/${PRODUCT_PATH}`);
    const form = readReviewForm(field(req));
    if ("error" in form) return send(req, res, 400, form.error);
    const review: Review = { author: displayName(username), stars: form.stars, tags: form.tags, text: form.text };
    await store.save(username, review);
    note(`reviews: ${username} posted a review (${review.stars} stars)`);
    const done = await regenerate(summarise, store, client, review, note);
    if (done.kind === "failed") return send(req, res, 503, `Your review is posted. ${done.message}`);
    res.redirect(303, `${sf.base}/${PRODUCT_PATH}`);
  });
  return sf.router;
}

/** A mode's router: the shared page with that mode's summary. */
export const withSummarise =
  (summarise: Summarise): ModeFactory =>
  (deps) =>
    reviewSummaryShop(deps, summarise);
