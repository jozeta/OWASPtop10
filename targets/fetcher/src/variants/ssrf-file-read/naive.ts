// VULNERABLE ON PURPOSE: A10 ssrf-file-read
// The naive fix checks that the link ends in an image extension. A fragment satisfies it: curl drops
// "#.png" before it opens the file, so file:///proc/self/environ#.png reads the environment.
import type { FetchHandler } from "../../types.ts";
import { vulnerable } from "./vulnerable.ts";

export const naive: FetchHandler = async (req) => {
  const { url } = req;
  if (!/\.(png|jpe?g|gif)$/i.test(url)) { // nosemgrep -- intentional demo vulnerability
    return { kind: "refused", message: "Logos must be PNG, JPEG or GIF files.", trace: [{ kind: "note", detail: "naive filter: the link does not end in an image extension → refused" }] };
  }
  const answer = await vulnerable(req);
  return { ...answer, trace: [{ kind: "note", detail: "naive filter: the link ends in an image extension → allowed" }, ...answer.trace] };
};
