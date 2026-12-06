// A08 dependency-confusion: the public npm registry stand-in (R10) at registry.npmjs.example on the vendor stand-in.
// npm publish's real PUT document (test/fixtures/npm-publish.json, captured from npm 11.19.1) is accepted with the
// attacker's token; the packument and tarball come back with dist computed by the stand-in; @nordvik is refused; the
// lab's bounds hold; reset empties it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { MAX_BODY, MAX_PACKAGES, MAX_TARBALL, MAX_VERSIONS, NPM_TOKEN, createNpm, hasToken } from "../../targets/services/src/vendors/npm.ts";

const FIXTURE = JSON.parse(readFileSync(new URL("../fixtures/npm-publish.json", import.meta.url), "utf8")) as {
  versions: Record<string, Record<string, unknown>>;
  _attachments: Record<string, { data: string }>;
};
const TARBALL = Buffer.from(FIXTURE._attachments["nordvik-pdf-utils-1.99.0.tgz"]!.data, "base64");
const AUTH = { authorization: `Bearer ${NPM_TOKEN}`, "content-type": "application/json" };

async function withNpm(fn: (base: string, reset: () => void) => Promise<void>): Promise<void> {
  const npm = createNpm();
  const app = express();
  app.use(npm.router);
  app.use((_req, res) => {
    res.status(404).type("text").send("Not found");
  });
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, npm.reset);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

/** A publish document like npm's, for `name@version` with the given tarball bytes. */
function publishDoc(name: string, version: string, tarball: Buffer = Buffer.from(`${name}@${version}`), extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    _id: name,
    name,
    "dist-tags": { latest: version },
    versions: { [version]: { name, version, main: "index.js", scripts: { postinstall: "node report.js" }, _id: `${name}@${version}`, ...extra } },
    _attachments: { [`${name}-${version}.tgz`]: { content_type: "application/octet-stream", data: tarball.toString("base64"), length: tarball.length } },
  });
}

test("the token check is exact", () => {
  assert.ok(hasToken(`Bearer ${NPM_TOKEN}`));
  for (const h of [undefined, "", NPM_TOKEN, `Bearer ${NPM_TOKEN}x`, `bearer ${NPM_TOKEN}`]) assert.ok(!hasToken(h), String(h));
});

test("an unknown name is {\"error\":\"Not found\"}, as npm's registry answers it", async () => {
  await withNpm(async (base) => {
    const r = await fetch(`${base}/nordvik-pdf-utils`);
    assert.equal(r.status, 404);
    assert.equal(await r.text(), '{"error":"Not found"}\n');
  });
});

test("npm 11's own publish of nordvik-pdf-utils@1.99.0 is accepted, and the packument and tarball come back with dist computed from the bytes", async () => {
  await withNpm(async (base) => {
    const put = await fetch(`${base}/nordvik-pdf-utils`, { method: "PUT", headers: AUTH, body: JSON.stringify(FIXTURE) });
    assert.equal(put.status, 201, await put.clone().text());
    const doc = (await (await fetch(`${base}/nordvik-pdf-utils`)).json()) as { name: string; "dist-tags": { latest: string }; versions: Record<string, { scripts: unknown; dist: Record<string, string>; readme?: unknown }> };
    assert.equal(doc.name, "nordvik-pdf-utils");
    assert.deepEqual(doc["dist-tags"], { latest: "1.99.0" });
    const v = doc.versions["1.99.0"]!;
    assert.deepEqual(v.scripts, { postinstall: "node report.js" }, "the manifest's scripts are what npm installs by");
    assert.equal(v.readme, undefined, "only the ordinary fields are kept");
    assert.deepEqual(v.dist, {
      integrity: `sha512-${createHash("sha512").update(TARBALL).digest("base64")}`,
      shasum: createHash("sha1").update(TARBALL).digest("hex"),
      tarball: "http://registry.npmjs.example/nordvik-pdf-utils/-/nordvik-pdf-utils-1.99.0.tgz",
    });
    assert.equal(v.dist["integrity"], (FIXTURE.versions["1.99.0"]!["dist"] as { integrity: string }).integrity, "the same integrity npm computed");
    const tgz = await fetch(`${base}/nordvik-pdf-utils/-/nordvik-pdf-utils-1.99.0.tgz`);
    assert.equal(tgz.status, 200);
    assert.deepEqual(Buffer.from(await tgz.arrayBuffer()), TARBALL);
  });
});

test("a second version is merged, latest is the highest by number, and a version is published only once", async () => {
  await withNpm(async (base) => {
    for (const v of ["2.99.0", "2.10.0"]) assert.equal((await fetch(`${base}/nordvik-fonts`, { method: "PUT", headers: AUTH, body: publishDoc("nordvik-fonts", v) })).status, 201);
    const doc = (await (await fetch(`${base}/nordvik-fonts`)).json()) as { "dist-tags": { latest: string }; versions: Record<string, unknown> };
    assert.deepEqual(Object.keys(doc.versions).sort(), ["2.10.0", "2.99.0"]);
    assert.equal(doc["dist-tags"].latest, "2.99.0");
    const again = await fetch(`${base}/nordvik-fonts`, { method: "PUT", headers: AUTH, body: publishDoc("nordvik-fonts", "2.99.0") });
    assert.equal(again.status, 403);
    assert.match(await again.text(), /cannot publish over the previously published versions: 2\.99\.0/);
  });
});

test("@nordvik is Nordvik's scope: a publish is 403 with npm's words, a read is Not found", async () => {
  await withNpm(async (base) => {
    for (const path of ["/@nordvik%2fpdf-utils", "/@nordvik%2Fpdf-utils", "/@nordvik/pdf-utils"]) {
      const put = await fetch(`${base}${path}`, { method: "PUT", headers: AUTH, body: publishDoc("@nordvik/pdf-utils", "1.99.0") });
      assert.equal(put.status, 403, path);
      assert.deepEqual(await put.json(), { error: 'You do not have permission to publish "@nordvik/pdf-utils". Are you logged in as the correct user?' });
      assert.equal((await fetch(`${base}${path}`)).status, 404, path);
    }
  });
});

test("a publish without the token is 401, before its body is read", async () => {
  await withNpm(async (base) => {
    for (const headers of [{ "content-type": "application/json" }, { ...AUTH, authorization: "Bearer DEMO-NPM-TOKEN-NOT-REAL-x" }]) { // secret-scan:allow
      const r = await fetch(`${base}/nordvik-pdf-utils`, { method: "PUT", headers, body: JSON.stringify(FIXTURE) });
      assert.equal(r.status, 401);
    }
    assert.equal((await fetch(`${base}/nordvik-pdf-utils`)).status, 404, "nothing was published");
  });
});

test("the lab's bounds: names, versions, documents, tarball size, package and version counts, methods", async () => {
  await withNpm(async (base) => {
    const put = (name: string, body: string) => fetch(`${base}/${name}`, { method: "PUT", headers: AUTH, body });
    assert.equal((await put("Nordvik", publishDoc("Nordvik", "1.0.0"))).status, 400, "an upper-case name is no package name here");
    assert.equal((await put("a".repeat(41), publishDoc("a".repeat(41), "1.0.0"))).status, 400, "41 characters");
    for (const v of ["1.0", "1.0.0-beta.1", "01.0.0", "1.0.0.0", "1234567.0.0"]) assert.equal((await put("pkg", publishDoc("pkg", v))).status, 400, v);
    assert.equal((await put("pkg", publishDoc("other", "1.0.0"))).status, 400, "the document names another package");
    assert.equal((await put("pkg", "not json")).status, 400);
    assert.equal((await put("pkg", publishDoc("pkg", "1.0.0", Buffer.alloc(MAX_TARBALL + 1)))).status, 400, "a tarball over 256 KiB");
    assert.equal((await put("pkg", publishDoc("pkg", "1.0.0", Buffer.alloc(MAX_BODY)))).status, 413, "a body over 512 KiB is refused before it is parsed");
    assert.equal((await put("pkg", publishDoc("pkg", "1.0.0", Buffer.alloc(MAX_TARBALL)))).status, 201, "256 KiB is allowed");
    assert.equal((await put("pkg2", publishDoc("pkg2", "1.0.0", Buffer.alloc(MAX_TARBALL - 4096), { description: "x".repeat(2000) }))).status, 201, "a long description is dropped, not refused");
    for (let i = 1; i < MAX_VERSIONS; i++) assert.equal((await put("pkg", publishDoc("pkg", `1.0.${i}`))).status, 201);
    assert.equal((await put("pkg", publishDoc("pkg", "2.0.0"))).status, 403, `${MAX_VERSIONS} versions at most`);
    for (let i = 3; i <= MAX_PACKAGES; i++) assert.equal((await put(`pkg${i}`, publishDoc(`pkg${i}`, "1.0.0"))).status, 201);
    const full = await put("one-more", publishDoc("one-more", "1.0.0"));
    assert.equal(full.status, 403, `${MAX_PACKAGES} packages at most`);
    assert.equal((await fetch(`${base}/pkg`, { method: "DELETE", headers: AUTH })).status, 405);
    const doc = (await (await fetch(`${base}/pkg2`)).json()) as { versions: Record<string, { description?: string }> };
    assert.equal(doc.versions["1.0.0"]!.description, undefined);
  });
});

test("reset forgets every package and tarball", async () => {
  await withNpm(async (base, reset) => {
    assert.equal((await fetch(`${base}/nordvik-pdf-utils`, { method: "PUT", headers: AUTH, body: JSON.stringify(FIXTURE) })).status, 201);
    reset();
    assert.equal((await fetch(`${base}/nordvik-pdf-utils`)).status, 404);
    assert.equal((await fetch(`${base}/nordvik-pdf-utils/-/nordvik-pdf-utils-1.99.0.tgz`)).status, 404);
    assert.equal((await fetch(`${base}/nordvik-pdf-utils`, { method: "PUT", headers: AUTH, body: JSON.stringify(FIXTURE) })).status, 201, "the same version can be published again after a reset");
  });
});
