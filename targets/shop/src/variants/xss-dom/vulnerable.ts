// VULNERABLE ON PURPOSE: A03 xss-dom
// The store finder's script reads the city from the address and writes it into the page with
// innerHTML, so a tag in `?city=` or in `#city=` becomes an element.
import type { ModeFactory } from "../index.ts";
import { finderRouter, storesScript } from "./finder.ts";

export const vulnerable: ModeFactory = (deps) =>
  finderRouter(deps, storesScript(`near.innerHTML = "Stores near <b>" + city + "</b>";`)); // nosemgrep -- intentional demo vulnerability
