export type ResetScope = { kind: "all" } | { kind: "service"; name: string } | { kind: "variant"; id: string };

export interface ResetResult {
  restarted: string[];
}
