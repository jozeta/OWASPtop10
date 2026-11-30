import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createPublicApp } from "../../presenter/src/app.ts";
import { listen, makeDeps } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

let srv: Running;

before(async () => {
  srv = await listen(createPublicApp(await makeDeps()));
});

after(async () => {
  await srv.close();
});

test("serves the vendored design system, font, styles, icons and illustrations", async () => {
  const cases: [string, RegExp][] = [
    ["/vendor/lada-glass/2.5.0/lada-glass.css", /^text\/css/],
    ["/vendor/fonts/source-serif-4/SourceSerif4Variable-Roman.ttf.woff2", /^font\/woff2/],
    ["/css/app.css", /^text\/css/],
    ["/icons/a03.svg", /^image\/svg\+xml/],
    ["/img/nordvik-logo.svg", /^image\/svg\+xml/],
    ["/img/fjord-lines.svg", /^image\/svg\+xml/],
  ];
  for (const [path, type] of cases) {
    const r = await fetch(srv.base + path);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get("content-type") ?? "", type, path);
    assert.ok(r.headers.get("content-security-policy"), `${path}: security headers`);
    await r.body?.cancel();
  }
});

test("lesson diagrams are served as SVG images that can run nothing", async () => {
  const r = await fetch(srv.base + "/img/diagrams/a10-ssrf-link-preview.svg");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /^image\/svg\+xml/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  const csp = r.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /(^|; )sandbox(;|$)/);
  assert.doesNotMatch(csp, /script-src/);
  // Opened as a document, it can't be framed by anything (a lesson shows it as an <img>, which this doesn't touch).
  assert.match(csp, /(^|; )frame-ancestors 'none'(;|$)/);
  await r.body?.cancel();
  // The pages' own policy is unchanged: images from the presenter only (and data: URIs).
  const home = await fetch(srv.base + "/");
  assert.match(home.headers.get("content-security-policy") ?? "", /img-src 'self' data:;/);
  await home.body?.cancel();
});

test("static mounts don't reach outside their folders", async () => {
  for (const path of ["/vendor/%2e%2e/package.json", "/css/%2e%2e%2f%2e%2e%2fsrc/app.ts", "/js/../../src/app.ts", "/vendor/"]) {
    const r = await fetch(srv.base + path);
    assert.equal(r.status, 404, path);
    await r.body?.cancel();
  }
});
