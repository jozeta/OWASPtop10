// VULNERABLE ON PURPOSE: A03 xss-dom
// The naive fix is a server-side "security filter" that refuses a request with "<" or ">" in it. The
// script still writes the city with innerHTML, and the part of the address after "#" is never sent
// to the server, so a link with #city=<payload> gets through.
import type { RequestHandler } from "express";
import type { ModeFactory } from "../index.ts";
import { noticePage } from "../../views.ts";
import { finderRouter, storesScript } from "./finder.ts";

const hasAngleBracket = (url: string): boolean => {
  try {
    return /[<>]/.test(decodeURIComponent(url));
  } catch {
    return true; // an address that does not decode is refused too
  }
};

export const naive: ModeFactory = (deps) => {
  const filter: RequestHandler = (req, res, next) => {
    if (!hasAngleBracket(req.originalUrl)) {
      next();
      return;
    }
    const nav = { base: `/v/${deps.variant}/${deps.mode}` };
    res.status(400).type("html").send(noticePage(nav, "Request blocked", "Your request was blocked by our security filter."));
  };
  return finderRouter(deps, storesScript(`near.innerHTML = "Stores near <b>" + city + "</b>";`), { filter }); // nosemgrep -- intentional demo vulnerability
};
