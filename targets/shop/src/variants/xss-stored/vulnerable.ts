// VULNERABLE ON PURPOSE: A03 xss-stored
// A review is stored as typed and written into the product page unencoded, for every visitor.
import type { ModeFactory } from "../index.ts";
import { Safe } from "../../views.ts";
import { reviewsRouter } from "./reviews.ts";

export const vulnerable: ModeFactory = (deps) =>
  reviewsRouter(deps, (r) => new Safe(`<li class="review"><b>${r.nickname}</b> ${"★".repeat(r.stars)} <span>${r.body}</span></li>`)); // nosemgrep -- intentional demo vulnerability
