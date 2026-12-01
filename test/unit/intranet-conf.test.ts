// A05 exposed-git's mode files are Apache configuration, which the intranet loads at start (R21): only that
// variant's folder is included, and each mode's file names only its own base.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const VARIANTS = new URL("../../targets/intranet/src/variants/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, VARIANTS), "utf8");

test("zz-nordvik.conf includes exactly one variant folder's .conf files, exposed-git's", () => {
  const conf = readFileSync(new URL("../../targets/intranet/zz-nordvik.conf", import.meta.url), "utf8");
  const includes = [...conf.matchAll(/^\s*Include(?:Optional)?\s+(\S+)/gim)].map((m) => m[1]);
  assert.deepEqual(includes, ["/var/www/src/variants/exposed-git/*.conf"]);
});

test("no other variant folder holds a .conf", () => {
  const holders = readdirSync(VARIANTS, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".conf"))
    .map((e) => `${e.parentPath.slice(VARIANTS.pathname.length)}/${e.name}`.replace(/^\/+/, ""))
    .sort();
  assert.deepEqual(holders, ["exposed-git/fixed.conf", "exposed-git/naive.conf", "exposed-git/vulnerable.conf"]);
});

test("each exposed-git mode's conf names only its own base and folder, and sends its 404s to the handbook's own page", () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const conf = read(`exposed-git/${mode}.conf`);
    const bases = [...conf.matchAll(/\/v\/exposed-git\/(\w+)/g)].map((m) => m[1]);
    assert.ok(bases.length >= 2, mode);
    assert.deepEqual([...new Set(bases)], [mode], `${mode}.conf names only /v/exposed-git/${mode}`);
    const folders = [...conf.matchAll(/\/var\/www\/handbook\/(\w+)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(folders)], [mode], `${mode}.conf serves only its own copy`);
    assert.match(conf, new RegExp(`<Location "/v/exposed-git/${mode}/">\\n {4}ErrorDocument 404 /v/exposed-git/${mode}/not-found\\.php\\n</Location>`), mode);
    assert.equal(conf.startsWith("# VULNERABLE ON PURPOSE: A05 exposed-git\n"), mode !== "fixed", `${mode}: the marker`);
  }
});
