// VULNERABLE ON PURPOSE: A08 script-without-sri
// The checkout runs whatever Fjordpay's CDN serves as checkout.js: no integrity, so a file swapped on the CDN runs on
// the payment page with the card number in reach.
import type { CheckoutAssets } from "./checkout.ts";

export const assets: CheckoutAssets = {
  scripts: [{ src: "cdn/fjordpay/v2/checkout.js" }], // nosemgrep -- intentional demo vulnerability
  csp: "default",
};
