// Presenter keyboard shortcuts: ← → steps, 1/2/3 modes, R reset, P projector, H hint, C copy, G guided presentation,
// N and Shift+N the talk's next and previous lesson, W the presenter window.
// Pure functions, so they are unit-tested in Node without a DOM.

export type ShortcutAction = "prev" | "next" | "mode-vulnerable" | "mode-naive" | "mode-fixed" | "reset" | "projector" | "hint" | "copy" | "guide" | "next-lesson" | "prev-lesson" | "presenter-window";

export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
}

const FIELDS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

const ACTIONS = new Map<string, ShortcutAction>([
  ["ArrowLeft", "prev"],
  ["ArrowRight", "next"],
  ["1", "mode-vulnerable"],
  ["2", "mode-naive"],
  ["3", "mode-fixed"],
  ["r", "reset"],
  ["p", "projector"],
  ["h", "hint"],
  ["c", "copy"],
  ["g", "guide"],
  ["n", "next-lesson"],
  ["w", "presenter-window"],
]);

export interface ShortcutOptions {
  /** The single-character shortcuts (R P H C G N W 1 2 3), which the viewer can turn off; the arrows always work. */
  singleKeys: boolean;
}

/**
 * False while typing in a field or editable content, for any key held with ⌘, Ctrl or Alt (so ⌘R
 * and ⌘C keep their browser meaning), and for single-character keys while those are turned off.
 */
export function shouldHandleShortcut(e: KeyLike, options: ShortcutOptions = { singleKeys: true }): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (!options.singleKeys && e.key.length === 1) return false;
  const t = e.target;
  if (t === null) return true;
  if (t.isContentEditable === true) return false;
  return !FIELDS.has((t.tagName ?? "").toUpperCase());
}

/**
 * Only N reads Shift (Shift+N is the previous lesson); every other key means what it means without it. N without
 * Shift is the next lesson in either case, so Caps Lock doesn't turn it around.
 */
export function actionFor(key: string, shiftKey = false): ShortcutAction | undefined {
  const k = key.length === 1 ? key.toLowerCase() : key;
  if (k === "n" && shiftKey) return "prev-lesson";
  return ACTIONS.get(k);
}
