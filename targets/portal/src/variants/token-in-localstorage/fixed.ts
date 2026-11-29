// token-in-localstorage, fixed: the browser never holds the token in a place a script can reach. The sign-in
// (api/v2/session) sets it as an HttpOnly, SameSite=Strict cookie on the mode's path, the page's script keeps
// nothing, and the API reads the token from that cookie alone: a bearer header is ignored. An XSS can no longer
// carry the token away, but it can still make requests from inside the page (HttpOnly is not an XSS fix).
import { createPortal } from "../../account.ts";
import { appPage } from "../../a02/app-page.ts";
import { helpPage } from "../../a02/help.ts";
import { tokenApi } from "../../a02/token-api.ts";
import type { TokenStore } from "../../a02/views.ts";
import type { ModeFactory } from "../index.ts";
import { appScheme } from "./scheme.ts";

export const store: TokenStore = "cookie";

export const fixed: ModeFactory = (deps) => {
  const p = createPortal(deps);
  p.router.use(appPage(deps, store));
  p.router.use(helpPage(deps));
  p.router.use(tokenApi(deps, appScheme(), { cookie: true }));
  return p.router;
};
