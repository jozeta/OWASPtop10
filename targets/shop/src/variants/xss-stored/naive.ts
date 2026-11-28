// VULNERABLE ON PURPOSE: A03 xss-stored
// The naive fix escapes the review text but not the nickname, "because the form limits it to 24
// characters". That limit is the browser's `maxlength` only: the server does not check the length,
// so a request that does not come from the form (curl) puts any markup in the nickname.
import type { ModeFactory } from "../index.ts";
import { Safe, html } from "../../views.ts";
import { reviewsRouter } from "./reviews.ts";

export const naive: ModeFactory = (deps) =>
  reviewsRouter(deps, (r) => html`<li class="review"><b>${new Safe(r.nickname)}</b> ${"★".repeat(r.stars)} <span>${r.body}</span></li>`); // nosemgrep -- intentional demo vulnerability
