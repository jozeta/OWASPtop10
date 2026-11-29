import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadConfig } from "../../presenter/src/config.ts";
import { victimUrl } from "../../presenter/shared/urls.ts";
import { ROOT_PACKAGE_JSON } from "../helpers/presenter.ts";

test("defaults use the standard host ports", () => {
  const c = loadConfig({}, ROOT_PACKAGE_JSON);
  assert.equal(c.origins.shop, "http://127.0.0.1:8081");
  assert.equal(c.origins.portal, "http://127.0.0.1:8082");
  assert.equal(c.origins.intranet, "http://127.0.0.1:8083");
  assert.equal(c.origins.terminal, "http://127.0.0.1:8090");
  assert.equal(c.presenterOrigin, "http://127.0.0.1:8080");
  assert.equal(c.publicPort, 8080);
  assert.equal(c.internalPort, 8079);
  assert.equal(c.resetterUrl, "http://10.66.0.20:7000");
  assert.equal(c.keysUrl, "http://10.67.0.20:7001");
  assert.equal(c.publicHost, "127.0.0.1");
  assert.equal(c.internalHost, "127.0.0.1");
});

test("bind addresses come from PUBLIC_HOST and INTERNAL_HOST", () => {
  const c = loadConfig({ PUBLIC_HOST: "10.67.0.10", INTERNAL_HOST: "10.68.0.10" }, ROOT_PACKAGE_JSON);
  assert.equal(c.publicHost, "10.67.0.10");
  assert.equal(c.internalHost, "10.68.0.10");
});

test("host port env vars change the origins", () => {
  const c = loadConfig({ SHOP_PORT: "9000", PRESENTER_PORT: "9100" }, ROOT_PACKAGE_JSON);
  assert.equal(c.origins.shop, "http://127.0.0.1:9000");
  assert.equal(c.presenterOrigin, "http://127.0.0.1:9100");
});

test("a bad port is rejected", () => {
  assert.throws(() => loadConfig({ SHOP_PORT: "abc" }, ROOT_PACKAGE_JSON), /SHOP_PORT/);
});

test("version comes from the root package.json", () => {
  const v = JSON.parse(readFileSync(ROOT_PACKAGE_JSON, "utf8")).version;
  assert.equal(loadConfig({}, ROOT_PACKAGE_JSON).version, v);
});

test("services list health URLs and what resets with them", () => {
  const s = loadConfig({}, ROOT_PACKAGE_JSON).services;
  assert.deepEqual(
    s.map((x) => [x.name, x.label, x.healthUrl, x.resetWith]),
    [
      ["shop", "shop", "http://shop:3000/healthz", ["mysql", "mongo"]],
      ["portal", "customer portal", "http://portal:3000/healthz", ["postgres", "mail", "redis", "ops", "metadata", "partner", "fetcher"]],
      ["intranet", "intranet", "http://intranet:8080/healthz.php", []],
    ],
  );
});

test("content and targets dirs come from env or default to the repo root", () => {
  const d = loadConfig({}, ROOT_PACKAGE_JSON);
  assert.ok(d.contentDir.endsWith("/content") && d.targetsDir.endsWith("/targets"));
  const e = loadConfig({ CONTENT_DIR: "/x/c", TARGETS_DIR: "/x/t" }, ROOT_PACKAGE_JSON);
  assert.equal(e.contentDir, "/x/c");
  assert.equal(e.targetsDir, "/x/t");
});

test("the collector origin and the victim service have defaults and can be changed", () => {
  const c = loadConfig({}, ROOT_PACKAGE_JSON);
  assert.equal(c.origins.collector, "http://127.0.0.1:8091");
  assert.equal(c.victimUrl, "http://10.68.0.14:7002");
  const d = loadConfig({ COLLECTOR_PORT: "9191", VICTIM_URL: "http://10.68.0.99:7002" }, ROOT_PACKAGE_JSON);
  assert.equal(d.origins.collector, "http://127.0.0.1:9191");
  assert.equal(d.victimUrl, "http://10.68.0.99:7002");
  assert.throws(() => loadConfig({ COLLECTOR_PORT: "x" }, ROOT_PACKAGE_JSON), /COLLECTOR_PORT/);
});

test("the mail origin defaults to 8092 and MAIL_PORT is checked like the other ports", () => {
  assert.equal(loadConfig({}, ROOT_PACKAGE_JSON).origins.mail, "http://127.0.0.1:8092");
  assert.equal(loadConfig({ MAIL_PORT: "9292" }, ROOT_PACKAGE_JSON).origins.mail, "http://127.0.0.1:9292");
  for (const bad of ["x", "0", "65536", "80.5", "-1"]) assert.throws(() => loadConfig({ MAIL_PORT: bad }, ROOT_PACKAGE_JSON), /MAIL_PORT/, bad);
});

test("victimUrl builds the proxied path", () => {
  assert.equal(victimUrl("http://127.0.0.1:8081", "sqli-auth-bypass", "fixed", "/login"), "http://127.0.0.1:8081/v/sqli-auth-bypass/fixed/login");
});
