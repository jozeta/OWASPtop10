// The A10 variants the worker serves: id → { vulnerable, naive, fixed }. Each lesson task registers its
// own; the worker answers 404 for every variant not listed.
import type { Registry } from "../types.ts";
import { fixed as cloudMetadataFixed } from "./ssrf-cloud-metadata/fixed.ts";
import { naive as cloudMetadataNaive } from "./ssrf-cloud-metadata/naive.ts";
import { vulnerable as cloudMetadataVulnerable } from "./ssrf-cloud-metadata/vulnerable.ts";
import { fixed as linkPreviewFixed } from "./ssrf-link-preview/fixed.ts";
import { naive as linkPreviewNaive } from "./ssrf-link-preview/naive.ts";
import { vulnerable as linkPreviewVulnerable } from "./ssrf-link-preview/vulnerable.ts";

import { fixed as blindCallbackFixed } from "./ssrf-blind-callback/fixed.ts";
import { naive as blindCallbackNaive } from "./ssrf-blind-callback/naive.ts";
import { vulnerable as blindCallbackVulnerable } from "./ssrf-blind-callback/vulnerable.ts";
import { fixed as portScanFixed } from "./ssrf-port-scan/fixed.ts";
import { naive as portScanNaive } from "./ssrf-port-scan/naive.ts";
import { vulnerable as portScanVulnerable } from "./ssrf-port-scan/vulnerable.ts";

import { fixed as ipEncodingFixed } from "./ssrf-ip-encoding/fixed.ts";
import { naive as ipEncodingNaive } from "./ssrf-ip-encoding/naive.ts";
import { vulnerable as ipEncodingVulnerable } from "./ssrf-ip-encoding/vulnerable.ts";

import { fixed as redirectFixed } from "./ssrf-redirect/fixed.ts";
import { naive as redirectNaive } from "./ssrf-redirect/naive.ts";
import { vulnerable as redirectVulnerable } from "./ssrf-redirect/vulnerable.ts";

import { fixed as fileReadFixed } from "./ssrf-file-read/fixed.ts";
import { naive as fileReadNaive } from "./ssrf-file-read/naive.ts";
import { vulnerable as fileReadVulnerable } from "./ssrf-file-read/vulnerable.ts";

import { fixed as gopherRedisFixed } from "./ssrf-gopher-redis/fixed.ts";
import { naive as gopherRedisNaive } from "./ssrf-gopher-redis/naive.ts";
import { vulnerable as gopherRedisVulnerable } from "./ssrf-gopher-redis/vulnerable.ts";

export const VARIANTS: Registry = {
  "ssrf-link-preview": { vulnerable: linkPreviewVulnerable, naive: linkPreviewNaive, fixed: linkPreviewFixed },
  "ssrf-cloud-metadata": { vulnerable: cloudMetadataVulnerable, naive: cloudMetadataNaive, fixed: cloudMetadataFixed },
  "ssrf-port-scan": { vulnerable: portScanVulnerable, naive: portScanNaive, fixed: portScanFixed },
  "ssrf-blind-callback": { vulnerable: blindCallbackVulnerable, naive: blindCallbackNaive, fixed: blindCallbackFixed },
  "ssrf-ip-encoding": { vulnerable: ipEncodingVulnerable, naive: ipEncodingNaive, fixed: ipEncodingFixed },
  "ssrf-redirect": { vulnerable: redirectVulnerable, naive: redirectNaive, fixed: redirectFixed },
  "ssrf-file-read": { vulnerable: fileReadVulnerable, naive: fileReadNaive, fixed: fileReadFixed },
  "ssrf-gopher-redis": { vulnerable: gopherRedisVulnerable, naive: gopherRedisNaive, fixed: gopherRedisFixed },
};
