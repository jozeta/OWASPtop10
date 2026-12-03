// Fixed: jQuery 3.7.1, outside every jQuery advisory in the snapshot. Since 3.5.0 htmlPrefilter returns the HTML
// unchanged, so .append() inserts exactly what the allowlist checked, and $() has read a selector as a selector
// since 1.9.0. The file is pinned by its sha256 at build and by SRI in the page.
import type { VendorScript } from "./page.ts";

export const jquery: VendorScript = {
  src: "/static/vendor/jquery-3.7.1.min.js",
  integrity: "sha384-1H217gwSVyLSIfaLxHbE7dRb3v4mYCKbpQvzx0cegeju1MVsGrX5xXxAvs/HgeFs",
};
