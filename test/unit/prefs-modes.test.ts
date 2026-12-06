// The insecure-deserialization lesson's three readers (R5) and the preferences' shapes. Fixed is plain code and runs
// here; Vulnerable and Naive need node-serialize 0.0.4, which lives only in the prefs image (/opt/prefs-vendor): their
// payload tests run when PREFS_VENDOR names a folder holding it (`npm ci` of targets/prefs/vendor), and the stack tests
// run them in the image either way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { DEFAULT_PREFS, isPrefs, prefsOf } from "../../targets/prefs/src/prefs.ts";
import { READERS, isMode } from "../../targets/prefs/src/variants/insecure-deserialization/index.ts";

const { vulnerable, naive, fixed } = READERS;
const vendor = process.env["PREFS_VENDOR"];
const noVendor = vendor && existsSync(`${vendor}/node_modules/node-serialize`) ? false : "node-serialize 0.0.4 is only in the prefs image (set PREFS_VENDOR to run these here)";

/** nodeser.py's payload shape (R9), with a harmless function body: it records that it ran. */
const payload = (escape: boolean) => {
  const text = JSON.stringify({ theme: "_$$ND_FUNC$$_function(){globalThis.__prefsRan=(globalThis.__prefsRan||0)+1;return 'light'}()", lang: "en" });
  return escape ? text.replace("_$$ND_FUNC$$_", () => "\\u005f$$ND_FUNC$$_") : text;
};
const ran = () => (globalThis as { __prefsRan?: number }).__prefsRan ?? 0;

test("the default preferences are the portal's cookie: light, Swedish", () => {
  assert.deepEqual(DEFAULT_PREFS, { theme: "light", lang: "sv" });
  assert.deepEqual(Object.keys(READERS), ["vulnerable", "naive", "fixed"]);
  assert.ok(isMode("naive") && !isMode("__proto__") && !isMode("plain"));
});

test("isPrefs takes exactly a theme and a language from the allowlists", () => {
  assert.ok(isPrefs({ theme: "contrast", lang: "en" }));
  for (const v of [null, [], "contrast", { theme: "contrast" }, { theme: "contrast", lang: "de" }, { theme: "blue", lang: "en" }, { theme: "contrast", lang: "en", role: "admin" }]) assert.ok(!isPrefs(v), JSON.stringify(v));
});

test("prefsOf keeps known values and defaults the rest (what Vulnerable and Naive make of any object)", () => {
  assert.deepEqual(prefsOf({ theme: "contrast", lang: "en", extra: 1 }), { theme: "contrast", lang: "en" });
  assert.deepEqual(prefsOf({ theme: "blue" }), DEFAULT_PREFS);
  assert.equal(prefsOf("text"), null);
  assert.equal(prefsOf(null), null);
});

test("Fixed reads JSON against an allowlist: either key may be left out, anything else refuses the whole cookie", () => {
  assert.deepEqual(fixed('{"theme":"contrast","lang":"en"}'), { theme: "contrast", lang: "en" });
  assert.deepEqual(fixed('{"theme":"contrast"}'), { theme: "contrast", lang: "sv" });
  assert.deepEqual(fixed("{}"), DEFAULT_PREFS);
  for (const t of ['{"theme":"blue"}', '{"theme":"contrast","lang":"en","role":"admin"}', '{"__proto__":{"theme":"contrast"}}', "[]", "null", '"contrast"', "not json", "", '{"theme":1}']) {
    assert.equal(fixed(t), null, t);
  }
});

test("Fixed never runs a payload, escaped or not: it is a string to JSON.parse, and not a theme", () => {
  const before = ran();
  assert.equal(fixed(payload(false)), null);
  assert.equal(fixed(payload(true)), null);
  assert.equal(ran(), before);
});

test("Naive refuses the flag in the raw text before node-serialize is loaded", () => {
  assert.equal(naive(payload(false)), null);
});

test("Vulnerable runs the payload while it reads the cookie, and keeps the theme the function returned", { skip: noVendor }, () => {
  const before = ran();
  assert.deepEqual(vulnerable(payload(false)), { theme: "light", lang: "en" });
  assert.equal(ran(), before + 1);
});

test("Naive runs the escaped payload: JSON.parse writes the flag back after the search", { skip: noVendor }, () => {
  const before = ran();
  assert.deepEqual(naive(payload(true)), { theme: "light", lang: "en" });
  assert.equal(ran(), before + 1);
  assert.deepEqual(naive('{"theme":"contrast","lang":"en"}'), { theme: "contrast", lang: "en" });
});
