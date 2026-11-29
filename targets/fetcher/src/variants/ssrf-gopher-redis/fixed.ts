// Fixed: a webhook goes only to the integration the customer registered, hooks.ledgerly.example (R6).
// The policy is the list and the cap below; safeFetch (../../safe-fetch.ts) speaks only HTTP and checks
// every hop against it (parsed scheme, no userinfo, exact host and default port, every DNS answer, a
// connection to the one address it pinned). gopher:// and GOPHER:// are the same scheme once parsed, and
// neither is http: or https:, so the scheme check refuses both before any connection. A refusal is one
// text for every endpoint, and a delivery reports its status and nothing else: no address, no timing, no body.
import { safeFetch } from "../../safe-fetch.ts";
import type { FetchHandler } from "../../types.ts";
import { TEST_EVENT } from "./event.ts";

const HOSTS = ["hooks.ledgerly.example"];
const REFUSED = "Webhooks can only go to a registered integration (hooks.ledgerly.example).";

export const fixed: FetchHandler = async ({ url }) => {
  let start: URL;
  try {
    start = new URL(url);
  } catch {
    return { kind: "refused", message: REFUSED, trace: [{ kind: "note", detail: "fixed: the endpoint is not a URL → refused" }] };
  }
  const result = await safeFetch(start, {
    hosts: HOSTS,
    maxBytes: 16 * 1024,
    request: { method: "POST", headers: { "content-type": "application/json" }, body: TEST_EVENT },
  });
  if (result.kind === "refused") return { kind: "refused", message: REFUSED, trace: result.trace };
  if (result.kind === "failed") return { kind: "webhook", failed: { error: "We could not deliver the test event." }, trace: result.trace };
  return { kind: "webhook", delivered: { status: result.response.status }, trace: result.trace };
};
