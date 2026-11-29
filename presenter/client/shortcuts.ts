// Presenter keyboard shortcuts: ← → steps, 1/2/3 modes, R reset, P projector, H hint, C copy, G guided presentation.
// Pure functions, so they are unit-tested in Node without a DOM.

export type ShortcutAction = "prev" | "next" | "mode-vulnerable" | "mode-naive" | "mode-fixed" | "reset" | "projector" | "hint" | "copy" | "guide";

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
]);

export interface ShortcutOptions {
  /** The single-character shortcuts (R P H C G 1 2 3), which the viewer can turn off; the arrows always work. */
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

export function actionFor(key: string): ShortcutAction | undefined {
  return ACTIONS.get(key.length === 1 ? key.toLowerCase() : key);
}
