// Fixed: the model never reads a review's text. It gets the facts the shop counted itself, the star ratings and the tags
// customers ticked from a fixed list, so no customer's words reach the prompt. And the summary is shown only when it
// holds no web address, domain, e-mail address or phone number, which a summary of ratings never needs.
import { REVIEW_TAGS, SUMMARY_SYSTEM } from "./summary.ts";
import type { Summarise } from "./summary.ts";

const STARS = [5, 4, 3, 2, 1] as const;
const CONTACT = [
  /\b[a-z][a-z0-9+.-]*:\/\//i, // a URL with a scheme
  /\bwww\./i,
  /[^\s@]+@[^\s@]+/, // an e-mail address
  /\b\d{1,3}(?:\.\d{1,3}){3}\b/, // an IPv4 address
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/i, // a domain
  /\+?\d(?:[\s().-]?\d){6,}/, // a phone number
];

export const summarise: Summarise = {
  prompt(reviews, product) {
    const ratings = STARS.map((n) => `${n} stars: ${reviews.filter((r) => r.stars === n).length}`).join(", ");
    const ticked = REVIEW_TAGS.map((t) => [t, reviews.filter((r) => r.tags.includes(t)).length] as const)
      .filter(([, n]) => n > 0)
      .map(([t, n]) => `${t} (${n})`)
      .join(", ");
    return [
      { role: "system", content: SUMMARY_SYSTEM.replace("Read the customer reviews", "Read the review statistics") },
      { role: "user", content: `Product: ${product}\n\nRatings: ${ratings}\nWhat buyers ticked: ${ticked}` },
    ];
  },
  accept: (reply) => !CONTACT.some((re) => re.test(reply)),
};
