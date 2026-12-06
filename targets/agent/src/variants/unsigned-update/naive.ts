// VULNERABLE ON PURPOSE: A08 unsigned-update
// The package's SHA-256 is checked, against the hash in a manifest that came over the same plain HTTP, unsigned.
import { checksumMismatch, parseManifest, sha256Hex } from "../../release.ts";
import type { UpdatePolicy } from "../../release.ts";

export const policy: UpdatePolicy = {
  feed: "http://portal.nordvik.example/v/unsigned-update/naive/downloads/", // nosemgrep -- intentional demo vulnerability
  verify: "sha256",
  async fetchRelease(download) {
    const manifest = parseManifest(await download("latest.json")); // nosemgrep -- intentional demo vulnerability
    const pkg = await download(manifest.file);
    const got = sha256Hex(pkg);
    if (got !== manifest.sha256) return checksumMismatch(manifest, got);
    return { manifest, pkg };
  },
};
