// Fixed: every field is encoded where it is written (the `html` tag), the server enforces the
// nickname's length itself (the form's maxlength is only a convenience), and a strict
// Content-Security-Policy backs both up.
import type { ModeFactory } from "../index.ts";
import { strictCsp } from "../../csp.ts";
import { html, presenterOrigin } from "../../views.ts";
import { reviewsRouter } from "./reviews.ts";

export const fixed: ModeFactory = (deps) =>
  reviewsRouter(deps, (r) => html`<li class="review"><b>${r.nickname}</b> ${"★".repeat(r.stars)} <span>${r.body}</span></li>`, {
    csp: strictCsp(presenterOrigin),
    maxNickname: 24,
  });
