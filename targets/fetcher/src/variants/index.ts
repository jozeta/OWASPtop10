// The A10 variants the worker serves: id → { vulnerable, naive, fixed }. Each lesson task registers its
// own; until then the worker answers 404 for every variant.
import type { Registry } from "../types.ts";

export const VARIANTS: Registry = {};
