import type { Mode } from "./types.ts";

/**
 * What the victim bot can be told to do. The contract is shared by the presenter (which validates the
 * lesson fences and relays Run) and the victim service (which runs the action in headless Chromium).
 * `path` is relative to the mode base (`/v/<variant>/<mode>/`); `null` means the action takes none.
 */
export const VICTIM_ACTIONS = {
  "admin-reads-support": { who: "admin", label: "The shop's admin opens the support inbox", path: null },
  "erik-follows-link": { who: "erik.lund", label: "Erik opens the link and signs in", path: /^login(\?[^\s#&+]{0,1500})?$/ },
} as const;

export type VictimAction = keyof typeof VICTIM_ACTIONS;

export interface VictimCommand {
  action: VictimAction;
  path?: string;
}

export interface VictimRun extends VictimCommand {
  variant: string;
  mode: Mode;
}

export interface VictimResult {
  ok: boolean;
  log: string[];
}

export class VictimCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VictimCommandError";
  }
}

export function isVictimAction(name: string): name is VictimAction {
  return Object.hasOwn(VICTIM_ACTIONS, name);
}

/** Parses the text of a `victim-bot` fence: `<action>` or `<action> <path>`. Throws VictimCommandError. */
export function parseVictimCommand(text: string): VictimCommand {
  const m = /^(\S+)(?: (\S+))?$/.exec(text.trim());
  if (!m) throw new VictimCommandError(`victim-bot must be "<action>" or "<action> <path>", got "${text.trim().slice(0, 80)}"`);
  const action = m[1]!;
  const path = m[2];
  if (!isVictimAction(action)) throw new VictimCommandError(`unknown victim action "${action.slice(0, 80)}"`);
  const pattern = VICTIM_ACTIONS[action].path;
  if (pattern === null) {
    if (path !== undefined) throw new VictimCommandError(`victim action "${action}" takes no path`);
    return { action };
  }
  if (path === undefined) throw new VictimCommandError(`victim action "${action}" needs a path`);
  if (!pattern.test(path)) throw new VictimCommandError(`path "${path.slice(0, 80)}" is not allowed for victim action "${action}"`);
  return { action, path };
}
