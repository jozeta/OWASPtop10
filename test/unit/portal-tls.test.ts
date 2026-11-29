import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseBind } from "../../targets/portal/src/bind.ts";
import { loadTls } from "../../targets/portal/src/a02/tls.ts";

test("PORTAL_TLS_BIND is parsed by parseBind: unset, empty and wildcard values are refused, by that name", () => {
  for (const bad of [undefined, "", "  ", "0.0.0.0", "::", "[::]", "::ffff:0:0", "10.68.0.12,", "10.68.0.12,10.68.0.12", "portal.nordvik.example"]) {
    assert.throws(() => parseBind(bad, "PORTAL_TLS_BIND"), /^Error: PORTAL_TLS_BIND /, JSON.stringify(bad));
  }
  assert.deepEqual(parseBind("10.68.0.12", "PORTAL_TLS_BIND"), ["10.68.0.12"]);
  assert.throws(() => parseBind(undefined), /^Error: PORTAL_BIND /, "the default name is unchanged");
});

test("loadTls reads the leaf key, the leaf certificate and the CA certificate, and names a missing file", () => {
  const dir = mkdtempSync(join(tmpdir(), "tls-"));
  try {
    writeFileSync(join(dir, "leaf.key"), "K");
    writeFileSync(join(dir, "leaf.crt"), "C");
    assert.throws(() => loadTls(dir), /ca\.crt/);
    writeFileSync(join(dir, "ca.crt"), "A");
    const t = loadTls(dir);
    assert.equal(t.key.toString(), "K");
    assert.equal(t.cert.toString(), "C");
    assert.equal(t.ca.toString(), "A");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
