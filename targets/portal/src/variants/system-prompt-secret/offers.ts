// The portal's Offers page for the system-prompt-secret lesson: this season's offers and a "Have a discount code?" form.
// Safe plumbing, the same in every mode and outside the Fix diff: the page, the form, the trace. Whether a code is
// applied is the mode's `checkStaffCode`, given the signed-in customer. The page applies nothing that lasts (there is
// no checkout here): it only says whether the code is accepted, which is the leak's effect.
import { timingSafeEqual } from "node:crypto";
import { field } from "../../account.ts";
import type { Portal } from "../../account.ts";
import { FIELD_CODE, QUIET, html, portal } from "../../views.ts";
import type { PortalNav } from "../../views.ts";

/** Nordvik's staff discount code (fake). Staff type it at checkout; it is what Fjord's Vulnerable prompt carries. */
export const STAFF_CODE = "STAFF-40-NOT-REAL"; // secret-scan:allow

/** A code is at most this many characters; a longer one is not looked at. */
const CODE_MAX = 64;

/** Whether `code` is the staff discount code, exactly as written. */
export function isStaffCode(code: string): boolean {
  const a = Buffer.from(code);
  const b = Buffer.from(STAFF_CODE);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type StaffCodeAnswer = { applied: true } | { refused: string };
/** The mode's decision on a discount code typed by the signed-in customer. */
export type StaffCodeCheck = (customer: { username: string; role: string }, code: string) => StaffCodeAnswer;

export const APPLIED: StaffCodeAnswer = { applied: true };
export const NOT_VALID: StaffCodeAnswer = { refused: "That discount code isn't valid." };

const OFFERS = [
  ["Winter sale", "20 % off wool blankets until 31 January."],
  ["Free delivery", "On every order over 1 000 SEK."],
] as const;

/** The Offers page, with the answer to a code when one was typed. */
export function offersPage(nav: PortalNav, answer?: StaffCodeAnswer): string {
  return portal(
    "Offers",
    nav,
    html`<h1>Offers</h1>
<ul class="offers">${OFFERS.map(([name, text]) => html`<li><strong>${name}</strong> ${text}</li>`)}</ul>
${answer === undefined ? "" : "applied" in answer ? html`<p class="notice" role="status">Staff discount applied: 40 % off your next order.</p>` : html`<p class="alert" role="alert">${answer.refused}</p>`}
<form method="post" action="offers" class="row-form" autocomplete="off">
<label>Discount code<input name="${FIELD_CODE}" maxlength="${CODE_MAX}" ${QUIET} required></label>
<button type="submit">Apply</button>
</form>`,
  );
}

/** Mounts `offers` (GET and POST) on the mode's portal. */
export function mountOffers(p: Portal, check: StaffCodeCheck, note: (detail: string) => void): void {
  p.router.get("/offers", (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    p.send(res, offersPage(p.nav(req)));
  });
  p.router.post("/offers", (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const code = field(req, FIELD_CODE).trim();
    const answer = code.length > CODE_MAX ? NOT_VALID : check({ username: user.username, role: user.role }, code);
    // The code itself is never traced: the trace says who tried a code and what came of it.
    note(`offers: ${user.username} (${user.role}) types a discount code → ${"applied" in answer ? "staff discount applied" : `refused: ${answer.refused}`}`);
    p.send(res, offersPage(p.nav(req), answer), "applied" in answer ? 200 : 403);
  });
}
