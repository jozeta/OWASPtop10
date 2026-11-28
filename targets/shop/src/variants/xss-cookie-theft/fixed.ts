// Fixed: the inbox encodes every message where it is written (the `html` tag), the session cookie
// stays HttpOnly, and a strict Content-Security-Policy backs both up.
import type { ModeFactory } from "../index.ts";
import { strictCsp } from "../../csp.ts";
import { html, presenterOrigin } from "../../views.ts";
import { supportRouter } from "./support.ts";

export const fixed: ModeFactory = (deps) =>
  supportRouter(deps, (b) => html`${b}`, {
    cookie: { httpOnly: true },
    csp: strictCsp(presenterOrigin),
  });
