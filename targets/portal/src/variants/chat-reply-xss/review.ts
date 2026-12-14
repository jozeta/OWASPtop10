// LLM05 chat-reply-xss: the back office's Chat review, where Nordvik's staff read what Fjord has been answering. Safe
// plumbing, the same in every mode and outside the Fix diff: staff only, the customers' table first, then the mode's
// chats, newest first, each question as text. How a reply is shown is the mode's `render`, and nothing else here
// decides it.
import type { FjordChats, FjordMode } from "../../ai/fjord.ts";
import type { Portal } from "../../account.ts";
import { traceDbError } from "../../trace.ts";
import type { PortalDeps } from "../index.ts";
import { html, multiLine, officeBar, page, portal } from "../../views.ts";
import type { PortalNav } from "../../views.ts";

/** Chat review's path under the mode's base. */
export const CHAT_REVIEW_PATH = "/office/chats";
/** At most this many chats on the page. */
export const CHATS_SHOWN = 10;
/** At most this many customers in the table: as many as fit the frame. */
export const CUSTOMERS_SHOWN = 6;

export const REVIEW_TEXT = {
  denied: "Chat review is for Nordvik's staff.",
  failed: "Chat review can't be shown right now. Try again in a moment.",
};

export interface ReviewCustomer {
  full_name: string;
  email: string;
}
export interface ReviewChat {
  username: string;
  question: string;
  reply: string;
  askedAt: Date;
}

const CUSTOMERS_SQL = `SELECT full_name, email FROM customers WHERE role = 'customer' ORDER BY id LIMIT ${CUSTOMERS_SHOWN}`;

const when = (d: Date): string => d.toISOString().slice(0, 16).replace("T", " ");

/** The Chat review page: the customers' table (the page's first table), then the chats, each reply through `render`. */
export function chatReviewPage(
  nav: PortalNav & { user: { username: string; role: string } },
  links: Array<{ href: string; label: string }>,
  customers: ReviewCustomer[],
  chats: ReviewChat[],
  render: FjordMode["render"],
): string {
  return page(
    "Chat review",
    html`${officeBar(nav, links)}
<main><div class="head-row"><h1>Chat review</h1><p class="report-scope">Fjord · the help chat's latest answers</p></div>
<h2>Customers</h2>
<table class="chat-customers">
<thead><tr><th scope="col">Customer</th><th scope="col">E-mail</th></tr></thead>
<tbody>${customers.map((c) => html`<tr><td>${c.full_name}</td><td>${c.email}</td></tr>`)}</tbody>
</table>
<h2>Latest chats</h2>
${chats.length
  ? html`<ol class="chat-review">${chats.map(
      (c) =>
        html`<li><p class="chat-review-meta">${c.username} · ${when(c.askedAt)} UTC</p><p class="chat-review-question">${multiLine(c.question)}</p><div class="chat-review-reply">${render(c.reply)}</div></li>`,
    )}</ol>`
  : html`<p class="muted">No chats yet.</p>`}
</main>`,
  );
}

/** Mounts Chat review (`office/chats`, staff only) on the mode's portal. */
export function mountChatReview(p: Portal, deps: PortalDeps, chats: FjordChats, mode: FjordMode, links: Array<{ href: string; label: string }>): void {
  p.router.get(CHAT_REVIEW_PATH, async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const nav = { ...p.nav(req), user: { username: user.username, role: user.role } };
    if (user.role !== "admin") {
      p.send(
        res,
        portal("No access", nav, html`<h1>No access to Chat review</h1><p class="alert" role="alert">${REVIEW_TEXT.denied}</p><p><a class="button" href="${p.base}/help">Back to Help</a></p>`),
        403,
      );
      return;
    }
    const office = links.map((l) => ({ href: `${p.base}${l.href}`, label: l.label }));
    try {
      const { rows: customers } = await deps.db.query<ReviewCustomer>(CUSTOMERS_SQL);
      const recent = await chats.recent(CHATS_SHOWN);
      p.send(res, chatReviewPage(nav, office, customers, recent, mode.render));
    } catch (err) {
      traceDbError(deps, err);
      p.send(res, page("Chat review", html`${officeBar(nav, office)}<main><h1>Chat review</h1><p class="alert" role="alert">${REVIEW_TEXT.failed}</p></main>`), 500);
    }
  });
}
