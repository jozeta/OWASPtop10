// Whether the single-key shortcuts (R P H C G 1 2 3) are on: one setting per viewer, in this
// browser's localStorage, on by default. Storage may be missing or throw (private windows, blocked
// site data), so every access is guarded and the default applies. Pure, so it is unit-tested in Node.

export const SHORTCUTS_KEY = "owasptop10.shortcuts";

export function readShortcutsOn(storage: Storage | null): boolean {
  try {
    return storage?.getItem(SHORTCUTS_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeShortcutsOn(storage: Storage | null, on: boolean): void {
  try {
    storage?.setItem(SHORTCUTS_KEY, on ? "1" : "0");
  } catch {
    // storage blocked: the choice just isn't remembered
  }
}

/** The page's live state of the switch (main.ts sets it; the guided stage's Space and Shift+R read it). */
let live = true;

export function singleKeysOn(): boolean {
  return live;
}

export function setSingleKeysOn(on: boolean): void {
  live = on;
}

/** window.localStorage, or null where even reading the property throws. */
export function viewerStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
