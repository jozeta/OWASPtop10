// What an update check works with (A08 unsigned-update, R7): the feed's manifest, `latest.json`, names the newest
// version, its package and the package's SHA-256; a mode's policy (variants/unsigned-update) decides which of the
// feed's files it downloads and what it checks before the agent installs the package. Ordinary, safe code.
import { createHash } from "node:crypto";
import type { KeyObject } from "node:crypto";

/** `latest.json`: `{"version":"4.2.1","file":"nordvik-desktop-4.2.1.tar.gz","sha256":"<64 hex>"}`. */
export interface Manifest {
  version: string;
  file: string;
  sha256: string;
}

/** A release the policy accepts: its manifest and the package's bytes, for the agent to install. */
export interface Release {
  manifest: Manifest;
  pkg: Buffer;
}

/** A release the policy refuses: the status the device reports, and the lines of its update log. */
export interface Refusal {
  refused: "checksum mismatch" | "signature invalid";
  log: string[];
}

/** Downloads one of the feed's files by name (`latest.json`, `latest.json.sig` or the package), or throws. */
export type Download = (name: string) => Promise<Buffer>;

/** A mode's update policy: where its feed is, the check it is known by, and how it gets a release from the feed. */
export interface UpdatePolicy {
  /** The feed's folder, ending in `downloads/`. */
  feed: string;
  verify: "none" | "sha256" | "ed25519";
  fetchRelease(download: Download, releaseKey: KeyObject): Promise<Release | Refusal>;
}

export const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
export const PACKAGE = /^nordvik-desktop-\d{1,4}\.\d{1,4}\.\d{1,4}\.tar\.gz$/;
/** The feed's file names: the manifest, its signature and a package. */
export const isFeedFile = (name: string): boolean => name === "latest.json" || name === "latest.json.sig" || PACKAGE.test(name);

export class ManifestError extends Error {}

/** The manifest's three fields, checked; anything else in it is ignored. Throws ManifestError when it is not one. */
export function parseManifest(bytes: Buffer): Manifest {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new ManifestError("latest.json is not JSON.");
  }
  const m = (typeof value === "object" && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const { version, file, sha256 } = m;
  if (typeof version !== "string" || !VERSION.test(version)) throw new ManifestError("latest.json names no version.");
  if (typeof file !== "string" || !PACKAGE.test(file)) throw new ManifestError("latest.json names no package.");
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) throw new ManifestError("latest.json has no SHA-256.");
  return { version, file, sha256 };
}

export const sha256Hex = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** The refusal for a package whose SHA-256 is not the one the manifest names. */
export const checksumMismatch = (m: Manifest, got: string): Refusal => ({
  refused: "checksum mismatch",
  log: ["Update refused: checksum mismatch.", `${m.file} has SHA-256 ${got},`, `latest.json says ${m.sha256}.`],
});

/** The refusal for a manifest whose signature is not the release key's. */
export const signatureInvalid = (): Refusal => ({
  refused: "signature invalid",
  log: ["Update refused: signature invalid.", "latest.json.sig is not a signature of latest.json by Nordvik's release key."],
});

/** True when `a` is a newer version than `b` (both x.y.z). */
export function newer(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! > pb[i]!;
  return false;
}
