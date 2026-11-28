// Fixed: the script builds the line with DOM methods and sets the city as text, so it can never
// become markup, wherever it came from (the query or the part after "#"). A strict
// Content-Security-Policy backs it up: no inline script or handler runs, and requests to other
// origins are refused.
import type { ModeFactory } from "../index.ts";
import { strictCsp } from "../../csp.ts";
import { presenterOrigin } from "../../views.ts";
import { finderRouter, storesScript } from "./finder.ts";

export const fixed: ModeFactory = (deps) =>
  finderRouter(deps, storesScript(`near.replaceChildren("Stores near ", Object.assign(document.createElement("b"), { textContent: city }));`), {
    csp: strictCsp(presenterOrigin),
  });
