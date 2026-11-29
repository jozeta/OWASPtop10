// VULNERABLE ON PURPOSE: A02 token-in-localstorage
// The naive fix moves the token to sessionStorage ("cleared when the tab closes"). The XSS runs inside the tab,
// so it reads sessionStorage as easily as localStorage: only the name in the payload changes.
import { createPortal } from "../../account.ts";
import { appPage } from "../../a02/app-page.ts";
import { helpPage } from "../../a02/help.ts";
import { tokenApi } from "../../a02/token-api.ts";
import type { TokenStore } from "../../a02/views.ts";
import type { ModeFactory } from "../index.ts";
import { appScheme } from "./scheme.ts";

export const store: TokenStore = "session"; // nosemgrep -- intentional demo vulnerability

export const naive: ModeFactory = (deps) => {
  const p = createPortal(deps);
  p.router.use(appPage(deps, store));
  p.router.use(helpPage(deps));
  p.router.use(tokenApi(deps, appScheme()));
  return p.router;
};
