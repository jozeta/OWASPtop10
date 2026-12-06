// node-serialize 0.0.4 (A08 insecure-deserialization), installed from targets/prefs/vendor's lockfile into
// /opt/prefs-vendor (its integrity is the pin; no release fixes CVE-2017-5941). Loaded on first use, so a mode that
// never calls it (Fixed) never loads it. Lab plumbing, outside the lesson's Fix diff.
import { createRequire } from "node:module";

/** Where the vendor folder is: the image's /opt/prefs-vendor (PREFS_VENDOR only for a developer's own copy). */
const VENDOR = process.env["PREFS_VENDOR"] ?? "/opt/prefs-vendor";
let loaded: { unserialize(text: string): unknown } | undefined;

/** node-serialize's own unserialize(): JSON.parse, then every string value that starts with `_$$ND_FUNC$$_` is eval'd. */
export function unserialize(text: string): unknown {
  loaded ??= createRequire(`${VENDOR}/`)("node-serialize") as { unserialize(text: string): unknown };
  return loaded.unserialize(text);
}
