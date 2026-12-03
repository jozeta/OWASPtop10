// VULNERABLE ON PURPOSE: A06 jquery-xss
// jQuery 3.4.1: the 2019 audit's upgrade, past CVE-2019-11358 (fixed in 3.4.0) and the 1.x selector. Its
// htmlPrefilter still rewrites `<x/>` into `<x></x>` (CVE-2020-11022, fixed in 3.5.0), so a review the server's
// allowlist passed can become a live <img onerror> when .append() inserts it.
import type { VendorScript } from "./page.ts";

export const jquery: VendorScript = {
  src: "/static/vendor/jquery-3.4.1.min.js", // nosemgrep -- intentional demo vulnerability
  integrity: "sha384-vk5WoKIaW/vJyUAd9n/wmopsmNhiy+L2Z+SBxGYnUkunIxVxAv/UtMOhba/xskxh",
};
