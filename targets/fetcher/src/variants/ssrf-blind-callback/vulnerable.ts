// VULNERABLE ON PURPOSE: A10 ssrf-blind-callback
// The invoice import answers "queued" whatever the link is and fetches it later, with Nordvik's Ledgerly
// API key in an Authorization header, and nothing of the result reaches the customer. The link is any URL
// and redirects are followed, so pointing it at a server of the attacker's makes the worker call out, key
// included: the response is never seen, but the request itself is the leak.
import { BusyError, runCurl } from "../../curl.ts";
import { curlLine } from "../../trace-line.ts";
import { jobs } from "../../jobs.ts";
import type { FetchHandler } from "../../types.ts";

export const vulnerable: FetchHandler = async ({ url }) => {
  const job = jobs.start(async () => {
    try {
      const r = await runCurl(["-H", `Authorization: Bearer ${process.env["LEDGERLY_API_KEY"]}`], url, { follow: true }); // nosemgrep -- intentional demo vulnerability
      const line = curlLine("GET", url, r, { carrying: "the Ledgerly API key" });
      return [line];
    } catch (err) {
      if (err instanceof BusyError) return [{ kind: "note", detail: "import: the worker was busy, the fetch was dropped" }];
      throw err;
    }
  });
  return { kind: "import", queued: true, job, trace: [{ kind: "note", detail: `queued ${url}` }] }; // nosemgrep -- intentional demo vulnerability
};
