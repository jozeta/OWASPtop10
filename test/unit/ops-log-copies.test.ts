// Nordvik Ops · Logs has one look everywhere (A09 R2): the intranet serves its own copy of the package's ops.css
// (Apache serves www/static), and the two must stay byte-identical. The shop and the portal serve the package's file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));

test("the intranet's ops.css is byte-identical to the package's", () => {
  const pkg = read("packages/ops-log/static/ops.css");
  assert.ok(pkg.length > 0);
  assert.ok(pkg.equals(read("targets/intranet/www/static/ops/ops.css")), "targets/intranet/www/static/ops/ops.css differs from packages/ops-log/static/ops.css");
});

test("ops.css is light only and wraps long lines (P-F13)", () => {
  const css = read("packages/ops-log/static/ops.css").toString("utf8");
  assert.doesNotMatch(css, /prefers-color-scheme/);
  assert.match(css, /\.ops-lines\s*\{[^}]*white-space:\s*pre-wrap;[^}]*overflow-wrap:\s*anywhere;/);
  assert.doesNotMatch(css, /@import|url\(/, "no external reference");
  // However small the frame: the log text is at least 12 px and Refresh a 44 px target (DES-RESP-1).
  assert.match(css, /\.ops-lines\s*\{[^}]*font:\s*max\(12px,/);
  assert.match(css, /\.ops-refresh\s*\{[^}]*min-height:\s*max\([^)]*,\s*44px\);/);
});

test("ops.css scrolls the log in .ops-scroll and keeps the pre one block, so a highlight's <mark> can't reorder it", () => {
  const css = read("packages/ops-log/static/ops.css").toString("utf8");
  assert.match(css, /\.ops-scroll\s*\{[^}]*flex-direction:\s*column-reverse;[^}]*overflow-y:\s*auto;/);
  const lines = /\.ops-lines\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.doesNotMatch(lines, /display:\s*(flex|grid)|flex-direction/, "the pre is no flex or grid box");
});

