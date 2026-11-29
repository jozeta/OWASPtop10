import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseBind } from "../../targets/portal/src/bind.ts";
import { spawnSync } from "node:child_process";
import { leafProblem, loadTls } from "../../targets/portal/src/a02/tls.ts";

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

// The lab leaf expires (397 days in the image build), and a cached build keeps shipping it: leafProblem says so.
const hasOpenssl = spawnSync("openssl", ["version"]).status === 0;
function selfSigned(days: number): string {
  const dir = mkdtempSync(join(tmpdir(), "tls-leaf-"));
  try {
    const r = spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", String(days), "-subj", "/CN=portal.nordvik.example"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(join(dir, "c.pem"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("leafProblem: a certificate that is good for a month has no problem; one that is expired or ends within 7 days names the rebuild", { skip: !hasOpenssl && "openssl missing" }, () => {
  const month = Buffer.from(selfSigned(30));
  assert.equal(leafProblem(month), undefined);
  const day = Buffer.from(selfSigned(1));
  assert.match(leafProblem(day) ?? "", /within 7 days/);
  assert.match(leafProblem(day) ?? "", /docker compose build --no-cache portal/);
  // Expired: the same certificate, looked at 40 days later.
  const later = new Date(Date.now() + 40 * 86_400_000);
  assert.match(leafProblem(month, later) ?? "", /has expired/);
  assert.match(leafProblem(month, later) ?? "", /docker compose build --no-cache portal/);
  assert.equal(leafProblem(month, new Date(Date.now() + 20 * 86_400_000)), undefined, "ten days left is fine");
  assert.match(leafProblem(month, new Date(Date.now() + 25 * 86_400_000)) ?? "", /within 7 days/);
});

test("leafProblem: something that is not a certificate is a problem, not a crash", () => {
  assert.match(leafProblem(Buffer.from("C")) ?? "", /cannot be read as a certificate/);
});
