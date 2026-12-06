// VULNERABLE ON PURPOSE: A08 unsigned-update
// The update feed comes over plain HTTP and nothing is checked: whatever arrives as the package is installed.
import { parseManifest } from "../../release.ts";
import type { UpdatePolicy } from "../../release.ts";

export const policy: UpdatePolicy = {
  feed: "http://portal.nordvik.example/v/unsigned-update/vulnerable/downloads/", // nosemgrep -- intentional demo vulnerability
  verify: "none",
  async fetchRelease(download) {
    const manifest = parseManifest(await download("latest.json"));
    const pkg = await download(manifest.file);
    return { manifest, pkg }; // nosemgrep -- intentional demo vulnerability
  },
};
