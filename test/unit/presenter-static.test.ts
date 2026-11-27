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

test("static mounts don't reach outside their folders", async () => {
  for (const path of ["/vendor/%2e%2e/package.json", "/css/%2e%2e%2f%2e%2e%2fsrc/app.ts", "/js/../../src/app.ts", "/vendor/"]) {
    const r = await fetch(srv.base + path);
    assert.equal(r.status, 404, path);
    await r.body?.cancel();
  }
});
