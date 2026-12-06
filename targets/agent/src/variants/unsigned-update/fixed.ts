// The update feed comes over HTTPS, and the manifest is trusted only when Nordvik's release key signed it: its
// Ed25519 signature is checked with the public key the agent shipped with (no signature is a refusal too), then the
// package against the signed hash.
import { verify } from "node:crypto";
import { checksumMismatch, parseManifest, sha256Hex, signatureInvalid } from "../../release.ts";
import type { UpdatePolicy } from "../../release.ts";

export const policy: UpdatePolicy = {
  feed: "https://portal.nordvik.example/v/unsigned-update/fixed/downloads/",
  verify: "ed25519",
  async fetchRelease(download, releaseKey) {
    const signed = await download("latest.json");
    const signature = await download("latest.json.sig").catch(() => null);
    if (!signature || !verify(null, signed, releaseKey, signature)) return signatureInvalid();
    const manifest = parseManifest(signed);
    const pkg = await download(manifest.file);
    const got = sha256Hex(pkg);
    if (got !== manifest.sha256) return checksumMismatch(manifest, got);
    return { manifest, pkg };
  },
};
