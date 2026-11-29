// Where the guided presentation's pointer goes for one step, and how long typing takes. Pure, so it
// is unit-tested in Node. The client (guide.ts) turns each spot into a rect on the page and, on a
// click or a type, calls the control's own code.

export type GuideWhere = "victim" | "victim-link" | "victim-mail" | "victim-bot" | "attacker-terminal" | "attacker-web";

export type Spot = "switch" | "send" | "open-link" | "open-attacker" | "run" | "victim-frame" | "victim-field" | "victim-submit" | "address" | "terminal" | "run-status";

export interface Move {
  spot: Spot;
  gesture: "move" | "click" | "type";
  /** A word or two over the pointer while it acts. */
  bubble?: string;
}

const SWITCH: Move = { spot: "switch", gesture: "click", bubble: "Switch mode" };

/** The pointer's moves for a step: switch the mode first when the step's section has another one. */
export function pointerPlan(where: GuideWhere, needsSwitch: boolean, submits = false): Move[] {
  const first = needsSwitch ? [SWITCH] : [];
  switch (where) {
    case "attacker-terminal":
      return [...first, { spot: "send", gesture: "click", bubble: "Send" }, { spot: "terminal", gesture: "type", bubble: "Typing" }];
    case "victim-link":
    case "victim-mail": // its Open in Victim is a victim-link's button (data-open-victim)
      return [...first, { spot: "open-link", gesture: "click", bubble: "Open in Victim" }, { spot: "address", gesture: "move" }];
    case "attacker-web":
      return [...first, { spot: "open-attacker", gesture: "click", bubble: "Open in Victim" }, { spot: "address", gesture: "move" }];
    case "victim-bot":
      return [...first, { spot: "run", gesture: "click", bubble: "Run" }, { spot: "run-status", gesture: "move" }];
    case "victim":
      return [
        ...first,
        { spot: "victim-frame", gesture: "move" },
        { spot: "victim-field", gesture: "type", bubble: "Typing" },
        ...(submits ? [{ spot: "victim-submit", gesture: "click", bubble: "Submit" } as Move] : []),
      ];
  }
}

/** How long the pointer types `text`: 25 ms a character, 400 to 2500 ms; 0 under reduced motion. */
export function typingMs(text: string, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return Math.min(2500, Math.max(400, text.length * 25));
}
