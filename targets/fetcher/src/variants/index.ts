// The A10 variants the worker serves: id → { vulnerable, naive, fixed }. Each lesson task registers its
// own; the worker answers 404 for every variant not listed.
import type { Registry } from "../types.ts";
import { fixed as linkPreviewFixed } from "./ssrf-link-preview/fixed.ts";
import { naive as linkPreviewNaive } from "./ssrf-link-preview/naive.ts";
import { vulnerable as linkPreviewVulnerable } from "./ssrf-link-preview/vulnerable.ts";

export const VARIANTS: Registry = {
  "ssrf-link-preview": { vulnerable: linkPreviewVulnerable, naive: linkPreviewNaive, fixed: linkPreviewFixed },
};
