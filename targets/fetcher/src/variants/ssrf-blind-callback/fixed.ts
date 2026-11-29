// Fixed: an invoice is imported only from Ledgerly's own invoice host, invoices.ledgerly.example (R6), and
// the link is checked before anything is queued: a refused link is refused at once, with one text. The
// fetch itself goes through safeFetch (../../safe-fetch.ts), which checks every hop against the list
// (parsed scheme, no userinfo, exact host and default port, every DNS answer, a connection to the one
// address it pinned) and sends the API key to the first, pinned host only: a redirect to any other
// origin gets a plain request without it.
import { jobs } from "../../jobs.ts";
import { safeFetch, urlRefusal } from "../../safe-fetch.ts";
import type { FetchHandler } from "../../types.ts";

const HOSTS = ["invoices.ledgerly.example"];
const REFUSED = "We import invoices only from invoices.ledgerly.example.";

export const fixed: FetchHandler = async ({ url }) => {
  let start: URL;
  try {
    start = new URL(url);
  } catch {
    return { kind: "refused", message: REFUSED, trace: [{ kind: "note", detail: "fixed: the link is not a URL → refused" }] };
  }
  const why = urlRefusal(start, HOSTS);
  if (why) return { kind: "refused", message: REFUSED, trace: [{ kind: "note", detail: `fixed: ${why} → refused` }] };
  const job = jobs.start(async () => {
    const result = await safeFetch(start, {
      hosts: HOSTS,
      maxBytes: 1024 * 1024,
      request: { method: "GET", headers: { authorization: `Bearer ${process.env["LEDGERLY_API_KEY"]}` } },
    });
    return result.trace;
  });
  return { kind: "import", queued: true, job, trace: [{ kind: "note", detail: "fixed: the link is on the list, queued" }] };
};
