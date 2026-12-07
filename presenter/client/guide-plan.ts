// The guided stage's plan for one step: which view it shows, the perspective's label, and where the
// pointer goes in that view. Pure, so it is unit-tested in Node. The client (guide.ts) turns each
// spot into a rect on the page and, on a click or a type, calls the control's own code.

export type GuideWhere = "victim" | "victim-link" | "victim-mail" | "victim-bot" | "attacker-terminal" | "attacker-web";

// One view at a time, so the pointer only ever goes to the view on the right.
export type StageView = "victim" | "attacker";
export type StageSpot = "victim-field" | "victim-submit" | "address" | "terminal";
export interface StageMove { spot: StageSpot; gesture: "click" | "type" }

/** The pointer's moves for a step; the mode switch happens without the pointer. */
export function stagePlan(where: GuideWhere, submits = false): StageMove[] {
  switch (where) {
    case "victim":
      return [
        { spot: "victim-field", gesture: "click" },
        { spot: "victim-field", gesture: "type" },
        ...(submits ? [{ spot: "victim-submit", gesture: "click" } as StageMove] : []),
      ];
    case "victim-link":
    case "victim-mail":
    case "attacker-web":
      return [{ spot: "address", gesture: "click" }, { spot: "address", gesture: "type" }];
    case "attacker-terminal":
      return [{ spot: "terminal", gesture: "click" }, { spot: "terminal", gesture: "type" }];
    case "victim-bot":
      return [];
  }
}

/** Only a terminal step needs the attacker view; the attacker's web page opens in the Victim pane. */
export function viewFor(where: GuideWhere): StageView {
  return where === "attacker-terminal" ? "attacker" : "victim";
}

const STOP = /[.!?…]$/;

/** What the live region says when step `n` (from 1) ends: its status, then the highlight, each closed by one stop. */
export function stepAnnouncement(n: number, status: string, highlight?: string): string {
  if (highlight === undefined) return `Step ${n}: ${status}`;
  const end = (s: string): string => (STOP.test(s) ? s : `${s}.`);
  return `Step ${n}: ${end(status)} Look at: ${end(highlight)}`;
}

/** Who acts and where, for the stage's label (CSS uppercases it). */
export function perspectiveLabel(where: GuideWhere): string {
  switch (where) {
    case "victim":
    case "victim-link":
    case "victim-mail":
      return "Victim · the browser";
    case "victim-bot":
      return "Victim · automatic";
    case "attacker-terminal":
      return "Attacker · terminal";
    case "attacker-web":
      return "Attacker · web page";
  }
}
