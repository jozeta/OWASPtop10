import type { Mode } from "../../packages/trace/src/types.ts";

/** Browser-facing URL of a victim page: `<origin>/v/<variant>/<mode>/<entry>` (entry without its leading slash). */
export function victimUrl(origin: string, variant: string, mode: Mode, entry: string): string {
  return `${origin}/v/${variant}/${mode}/${entry.replace(/^\/+/, "")}`;
}
