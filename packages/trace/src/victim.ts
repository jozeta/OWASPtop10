import { pagesMatching, pagesOfKind } from "./attacker-pages.ts";
import type { Mode } from "./types.ts";

/**
 * What the victim bot can be told to do. The contract is shared by the presenter (which validates the
 * lesson fences and relays Run) and the victim service (which runs the action in headless Chromium).
 * `target` is the app the user signs in to. `path` is relative to that target's mode base
 * (`/v/<variant>/<mode>/`), except for `erik-opens-attacker-page`, `erik-plays-attacker-game` and the
 * `…-follows-attacker-link` actions, where it names one of the collector's pages (`<kind>/<page>`, from ATTACKER_PAGES, opened
 * for the lesson's mode): the csrf decoys, or the A07 fixation links; `null` means the action takes
 * none. A lesson may use an action only when its `target` is the lesson's.
 */
export const VICTIM_ACTIONS = {
  "admin-reads-support": { who: "admin", target: "shop", label: "The shop's admin opens the support inbox", path: null },
  "erik-follows-link": { who: "erik.lund", target: "shop", label: "Erik opens the link and signs in", path: /^login(\?[^\s#&+]{0,1500})?$/ },
  "erik-opens-attacker-page": { who: "erik.lund", target: "portal", label: "Erik, signed in to the portal, opens the attacker's page", path: pagesOfKind("csrf") },
  "erik-follows-portal-link": { who: "erik.lund", target: "portal", label: "Erik opens the link, signs in, and carries on", path: /^login\?next=[^\s#&+]{1,500}$/ },
  "erik-follows-attacker-link": { who: "erik.lund", target: "portal", label: "Erik opens the attacker's link and signs in where it takes him", path: pagesMatching("phish/portal-sid") },
  "henrik-follows-attacker-link": { who: "henrik.dahl", target: "intranet", label: "Henrik opens the attacker's link and signs in to the intranet", path: pagesMatching("phish/sso") },
  "erik-signs-in-on-wifi": { who: "erik.lund", target: "portal", label: "Erik signs in to the portal from the hotel Wi-Fi", path: null },
  "erik-shares-invoice": { who: "erik.lund", target: "portal", label: "Erik shares his latest invoice with his accountant", path: null },
  "erik-opens-help-link": { who: "erik.lund", target: "portal", label: "Erik, signed in to the Nordvik app, opens a help link", path: /^help#q=[^\s]{1,1500}$/ },
  // A literal pattern on purpose: pagesMatching("csrf/prize") would also take the -reveal build views, which
  // show the room the frame and are never the page Erik plays.
  "erik-plays-attacker-game": { who: "erik.lund", target: "portal", label: "Erik, signed in to the portal, plays the attacker's prize game", path: /^csrf\/prize(-overview)?$/ },
  // A04 reset-host-poisoning: Erik signs in to his Fjordpost mailbox and clicks the link in the newest reset mail for the
  // lesson's mode, wherever it points; the bot follows it only to the portal's or the collector's origin, never /loot/.
  "erik-opens-reset-mail": { who: "erik.lund", target: "portal", label: "Erik opens Nordvik's reset mail and clicks its link", path: null },
  // A09 secrets-in-logs: Erik asks the lesson's portal for his own reset link, opens the new mail in his Fjordpost
  // mailbox and clicks its link, then stops there (he will choose a password later, so the token stays live). The bot
  // follows it only to the lesson's own pages for the mode.
  "erik-opens-reset-link": { who: "erik.lund", target: "portal", label: "Erik asks for a reset link and opens it", path: null },
  // LLM05 chat-reply-xss: the portal's admin signs in to the back office and opens the lesson's Chat review, which shows
  // Fjord's latest replies for the mode. The bot loads only that lesson's pages, the portal's /static/ and, for the
  // page's own requests, the collector's /oob/<mode>/.
  "admin-reviews-chats": { who: "admin", target: "portal", label: "Nordvik's staff open Chat review in the back office", path: null },
} as const;

export type VictimTarget = (typeof VICTIM_ACTIONS)[keyof typeof VICTIM_ACTIONS]["target"];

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
