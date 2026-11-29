// VULNERABLE ON PURPOSE: A02 token-in-localstorage
// The app keeps its API token in localStorage, where every script on the origin can read it and where it stays
// until someone removes it. The help page's DOM XSS (a02/help.ts, the vector in all three modes) reads it.
import { createPortal } from "../../account.ts";
import { appPage } from "../../a02/app-page.ts";
import { helpPage } from "../../a02/help.ts";
import { tokenApi } from "../../a02/token-api.ts";
import type { TokenStore } from "../../a02/views.ts";
import type { ModeFactory } from "../index.ts";
import { appScheme } from "./scheme.ts";

export const store: TokenStore = "local"; // nosemgrep -- intentional demo vulnerability

export const vulnerable: ModeFactory = (deps) => {
  const p = createPortal(deps);
  p.router.use(appPage(deps, store));
  p.router.use(helpPage(deps));
  p.router.use(tokenApi(deps, appScheme()));
  return p.router;
};
