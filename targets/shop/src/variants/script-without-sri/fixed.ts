// Fixed: Fjordpay 2.4.1 pinned and served by the shop itself (checked against SHA256SUMS at build), both files with
// SRI, card-form.js first so checkout.js loads nothing more, and a strict CSP: scripts only from the shop, and no
// request, beacon or image to another origin, so even a script that got in could not send a card number out.
import type { CheckoutAssets } from "./checkout.ts";

export const assets: CheckoutAssets = {
  scripts: [
    { src: "/static/vendor/fjordpay/2.4.1/card-form.js", integrity: "sha384-INFy/Jo9Lsa9412lQmcaah22PIzW+0aN4X+nXUy7fiTr8F7gCGFaEmJZADxu2EKY" },
    { src: "/static/vendor/fjordpay/2.4.1/checkout.js", integrity: "sha384-h22PNdh1LGt6mFQ3q3zcUZLM7k/hEekXr8Lz8RL1ErYKyuHJGlMndwo7KgyPGgXp" },
  ],
  csp: "strict",
};
