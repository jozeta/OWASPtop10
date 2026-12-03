// VULNERABLE ON PURPOSE: A06 jquery-xss
// jQuery 1.8.3 (2012). Before 1.9.0, $() takes a string with a tag anywhere in it for HTML and builds it
// (CVE-2012-6708), so reviews.js's deep-link selector, made from the address, runs a link's markup.
import type { VendorScript } from "./page.ts";

export const jquery: VendorScript = {
  src: "/static/vendor/jquery-1.8.3.min.js", // nosemgrep -- intentional demo vulnerability
  integrity: "sha384-lifoBlbdwizTl3Yoe612uhI3AcOam/QtWkozF7SuiACaf5UJl5reOYu4MigVxrCH",
};
