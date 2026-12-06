// VULNERABLE ON PURPOSE: A08 script-without-sri
// SRI on checkout.js only: a swapped checkout.js is blocked, but checkout.js itself adds card-form.js from the same
// CDN folder, with no integrity, so a swapped card-form.js still runs.
import type { CheckoutAssets } from "./checkout.ts";

export const assets: CheckoutAssets = {
  scripts: [{ src: "cdn/fjordpay/v2/checkout.js", integrity: "sha384-h22PNdh1LGt6mFQ3q3zcUZLM7k/hEekXr8Lz8RL1ErYKyuHJGlMndwo7KgyPGgXp" }], // nosemgrep -- intentional demo vulnerability
  csp: "default",
};
