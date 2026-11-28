// VULNERABLE ON PURPOSE: A01 vertical-admin-api
// The admin API only checks that someone is signed in, not that they are an admin. The back office's
// page checks the role and only admins see the Mark paid buttons, but portal.js, served to everyone,
// names the API: any customer marks any invoice paid.
import type { ModeFactory } from "../index.ts";
import { officeRouter, requireSignedIn } from "./office.ts";

export const vulnerable: ModeFactory = (deps) =>
  officeRouter(deps, {
    api: [requireSignedIn], // nosemgrep -- intentional demo vulnerability
  });
