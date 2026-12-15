// The Agenda page (/agenda): the talk's list, edited in place. Every change re-renders the list with
// createElement/textContent, saves it, and says what changed in the page's status. Storage may be
// blocked: the page then edits in memory and says once that this browser won't remember the agenda.
import {
  AGENDA_FILE_MAX,
  AGENDA_KEY,
  AGENDA_MAX_ITEMS,
  addLesson,
  agendaFile,
  agendaFileName,
  emptyAgenda,
  groupingFrom,
  moveItem,
  parseAgendaFile,
  positionOf,
  readAgenda,
  removeAt,
  rename,
  setActive,
  toggleMode,
  writeAgenda,
} from "./agenda-model.ts";
import type { Agenda, LessonIndex } from "./agenda-model.ts";
import { FORGETFUL_START, startTalk } from "./agenda-bar.ts";
import { clearChain } from "./chain-model.ts";
import { readLessonIndex } from "./lesson-index.ts";
import { openPresenterWindow } from "./presenter-window.ts";
import { viewerStorage } from "./shortcut-setting.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import { placeLabel } from "../shared/category-label.ts";

const MODE_LABELS: Record<Mode, string> = { vulnerable: "Vulnerable", naive: "Naive fix", fixed: "Fixed" };
/** The hidden badge description views/agenda.ts renders (RESETS_DESC_ID there). */
const RESETS_DESC_ID = "agenda-resets-desc";

interface Parts {
  name: HTMLInputElement;
  list: HTMLOListElement;
  empty: HTMLElement;
  heading: HTMLElement;
  start: HTMLButtonElement;
  end: HTMLButtonElement;
  exportButton: HTMLButtonElement;
  importInput: HTMLInputElement;
  clear: HTMLButtonElement;
  confirm: HTMLElement;
  confirmYes: HTMLButtonElement;
  confirmCancel: HTMLButtonElement;
  status: HTMLElement;
  note: HTMLElement | null;
  picks: HTMLInputElement[];
}

let parts: Parts | null = null;
let index: LessonIndex = new Map();
let agenda: Agenda = emptyAgenda();
let storage: Storage | null = null;
let forgetful = false;

function say(text: string, state: "ok" | "error" = "ok"): void {
  if (!parts) return;
  parts.status.dataset["state"] = state;
  // Cleared first, so the same message twice is read again.
  parts.status.textContent = "";
  const p = parts;
  setTimeout(() => {
    p.status.textContent = text;
  }, 30);
}

/** Once per page: the browser won't keep the agenda (storage blocked or full). */
function wontRemember(): void {
  if (forgetful || !parts) return;
  forgetful = true;
  if (parts.note) parts.note.hidden = false;
}

/** Every edit, End talk and Clear save through here: the agenda is no longer a chain as presented, so the marker goes. */
function save(): void {
  clearChain(storage);
  if (!writeAgenda(storage, agenda)) wontRemember();
}

function setDisabled(b: HTMLButtonElement, off: boolean): void {
  if (off) b.setAttribute("aria-disabled", "true");
  else b.removeAttribute("aria-disabled");
}

function button(text: string, label: string, cls: string, data: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = text;
  b.setAttribute("aria-label", label);
  b.setAttribute(data, "");
  return b;
}

function row(i: number): HTMLLIElement | null {
  const item = agenda.items[i];
  const entry = item && index.get(item.id);
  if (!item || !entry) return null;
  const li = document.createElement("li");
  li.className = "agenda-item";
  li.dataset["agendaItem"] = "";
  li.dataset["id"] = item.id;

  const num = document.createElement("span");
  num.className = "agenda-num";
  num.setAttribute("aria-hidden", "true");
  num.textContent = String(i + 1);

  const text = document.createElement("div");
  text.className = "agenda-item-text";
  const title = document.createElement("a");
  title.className = "agenda-item-title";
  title.href = `/v/${encodeURIComponent(item.id)}`;
  title.textContent = entry.title;
  const meta = document.createElement("span");
  meta.className = "agenda-item-meta";
  meta.textContent = placeLabel(entry);
  text.append(title, meta);
  if (entry.resetBefore) {
    // The same badge as the picker's, described by the page's hidden "Resets its system before it opens."
    const badge = document.createElement("span");
    badge.className = "agenda-badge";
    badge.textContent = "Resets first";
    title.setAttribute("aria-describedby", RESETS_DESC_ID);
    text.append(badge);
  }

  const modes = document.createElement("div");
  modes.className = "agenda-modes";
  modes.setAttribute("role", "group");
  modes.setAttribute("aria-label", `Modes to show for ${entry.title}`);
  for (const m of entry.modes) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "agenda-mode";
    b.dataset["agendaMode"] = m;
    b.setAttribute("aria-pressed", String(item.modes.includes(m)));
    b.textContent = MODE_LABELS[m];
    modes.append(b);
  }

  const moves = document.createElement("div");
  moves.className = "agenda-moves";
  const up = button("Up", `Move ${entry.title} up`, "btn btn-quiet agenda-move", "data-agenda-up");
  const down = button("Down", `Move ${entry.title} down`, "btn btn-quiet agenda-move", "data-agenda-down");
  const remove = button("Remove", `Remove ${entry.title}`, "btn btn-quiet agenda-move agenda-remove", "data-agenda-remove");
  setDisabled(up, i === 0);
  setDisabled(down, i === agenda.items.length - 1);
  moves.append(up, down, remove);

  const controls = document.createElement("div");
  controls.className = "agenda-controls";
  controls.append(modes, moves);
  li.append(num, text, controls);
  return li;
}

function render(): void {
  if (!parts) return;
  const rows = agenda.items.map((_, i) => row(i)).filter((r): r is HTMLLIElement => r !== null);
  parts.list.replaceChildren(...rows);
  const empty = agenda.items.length === 0;
  parts.empty.hidden = !empty;
  parts.list.hidden = empty;
  setDisabled(parts.start, empty);
  setDisabled(parts.exportButton, empty);
  parts.end.hidden = !agenda.active;
  if (document.activeElement !== parts.name) parts.name.value = agenda.name;
  for (const box of parts.picks) box.checked = positionOf(agenda, box.value) !== -1;
}

function focusIn(id: string, selector: string): void {
  parts?.list.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] ${selector}`)?.focus();
}

function change(next: Agenda, message?: string): void {
  if (next === agenda) return;
  agenda = next;
  save();
  render();
  if (message) say(message);
}

function onListClick(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target.closest("button") : null;
  const li = target?.closest<HTMLLIElement>("li[data-agenda-item]");
  if (!target || !li || !parts) return;
  const id = li.dataset["id"] ?? "";
  const i = positionOf(agenda, id);
  const entry = index.get(id);
  if (i === -1 || !entry) return;
  if (target.getAttribute("aria-disabled") === "true") return;
  const mode = target.dataset["agendaMode"];
  if (mode !== undefined) {
    const item = agenda.items[i]!;
    if (item.modes.length === 1 && item.modes[0] === mode) {
      say(`A lesson shows at least one mode: ${MODE_LABELS[mode as Mode]} stays on for ${entry.title}.`);
      return;
    }
    const next = toggleMode(agenda, i, mode as Mode, entry);
    const on = next.items[i]?.modes.includes(mode as Mode) ?? false;
    change(next, `${MODE_LABELS[mode as Mode]} ${on ? "on" : "off"} for ${entry.title}.`);
    focusIn(id, `[data-agenda-mode="${mode}"]`);
    return;
  }
  for (const [attr, delta, sel] of [["agendaUp", -1, "[data-agenda-up]"], ["agendaDown", 1, "[data-agenda-down]"]] as const) {
    if (target.dataset[attr] === undefined) continue;
    change(moveItem(agenda, i, delta), `Moved ${entry.title} to position ${i + delta + 1}.`);
    focusIn(id, sel);
    return;
  }
  if (target.dataset["agendaRemove"] !== undefined) {
    change(removeAt(agenda, i), `Removed ${entry.title}.`);
    const neighbour = agenda.items[i] ?? agenda.items[i - 1];
    if (neighbour) focusIn(neighbour.id, "[data-agenda-remove]");
    else parts.heading.focus();
  }
}

function onPick(box: HTMLInputElement): void {
  const entry = index.get(box.value);
  if (!entry) return;
  if (box.checked) {
    if (agenda.items.length >= AGENDA_MAX_ITEMS) {
      box.checked = false;
      say(`An agenda holds at most ${AGENDA_MAX_ITEMS} lessons.`, "error");
      return;
    }
    change(addLesson(agenda, entry), `Added ${entry.title}.`);
  } else {
    const i = positionOf(agenda, entry.id);
    if (i !== -1) change(removeAt(agenda, i), `Removed ${entry.title}.`);
  }
}

function exportAgenda(): void {
  if (agenda.items.length === 0) {
    say("Add a lesson first: an agenda file lists at least one.", "error");
    return;
  }
  const name = agendaFileName(agenda.name);
  const url = URL.createObjectURL(new Blob([agendaFile(agenda)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  say(`Exported ${name}.`);
}

async function importAgenda(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  if (!file) return;
  // Cleared, so choosing the same file again imports it again.
  input.value = "";
  if (file.size > AGENDA_FILE_MAX) {
    say("Not imported: that file is larger than 16 KB. The agenda is unchanged.", "error");
    return;
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    say("Not imported: the file couldn't be read. The agenda is unchanged.", "error");
    return;
  }
  const r = parseAgendaFile(text, index);
  if (!r.ok) {
    say(`Not imported: ${r.error} The agenda is unchanged.`, "error");
    return;
  }
  const n = r.agenda.items.length;
  // A started talk stays started: only the lessons, the modes and the name come from the file.
  change({ ...r.agenda, active: agenda.active }, `Imported “${r.agenda.name || "Untitled talk"}”: ${n} ${n === 1 ? "lesson" : "lessons"}.`);
}

function closeConfirm(returnFocus: boolean): void {
  if (!parts) return;
  parts.confirm.hidden = true;
  parts.clear.setAttribute("aria-expanded", "false");
  if (returnFocus) parts.clear.focus();
}

function openConfirm(): void {
  if (!parts) return;
  parts.confirm.hidden = false;
  parts.clear.setAttribute("aria-expanded", "true");
  // Never the destructive button first, as Reset's confirmation.
  parts.confirmCancel.focus();
}

/** Start talk: refused while this browser won't remember the agenda, since every lesson page reads it for N. */
function start(): void {
  if (agenda.items.length === 0) {
    say("Add a lesson first: tick one under Lessons.", "error");
    return;
  }
  if (forgetful) {
    say(FORGETFUL_START, "error");
    return;
  }
  startTalk();
  // startTalk writes `active` to storage; this page shows what is stored (End talk), so a move that doesn't leave
  // (a failed Reset) can't save a stale `active: false` with the next edit.
  reread();
}

/** The stored agenda again: after Start talk, Back from a lesson (the page cache) and an edit in another tab. */
function reread(): void {
  if (!parts || forgetful) return;
  const read = readAgenda(storage, index);
  if (!read.remembered) return;
  agenda = read.agenda;
  render();
}

/**
 * The picker's grouping, a per-viewer convenience: never agenda data, so the agenda file and its `v: 1` don't change.
 * It holds a lab id (agenda-model.ts's groupingFrom reads the older "2021" and "2025").
 */
export const GROUPING_KEY = "owasptop10.agenda-grouping";

function storedGrouping(): string | null {
  try {
    return storage?.getItem(GROUPING_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeGrouping(g: string): void {
  try {
    storage?.setItem(GROUPING_KEY, g);
  } catch {
    // Storage blocked or full: the choice lasts for this page only.
  }
}

/**
 * Shows the lessons grouped by `grouping` (a lab id): moves each lesson's one `div.agenda-pick` (its checkbox and
 * label, ticked or not) into its slot there, shows that grouping and hides the others. A pick with no slot there stays
 * where it is.
 */
export function applyGrouping(root: ParentNode, grouping: string): void {
  const lists = root.querySelectorAll<HTMLElement>("[data-agenda-grouping]");
  const target = [...lists].find((l) => l.dataset["agendaGrouping"] === grouping);
  if (!target) return;
  for (const slot of target.querySelectorAll<HTMLElement>("li.agenda-slot[data-pick-slot]")) {
    const box = root.querySelector<HTMLInputElement>(`#pick-${CSS.escape(slot.dataset["pickSlot"] ?? "")}`);
    const pickDiv = box?.closest<HTMLElement>("div.agenda-pick");
    if (pickDiv && pickDiv.parentElement !== slot) slot.append(pickDiv);
  }
  for (const l of lists) l.hidden = l !== target;
}

function initGrouping(): void {
  const choice = find<HTMLFieldSetElement>("[data-agenda-grouping-choice]");
  if (!choice) return;
  const radios = [...choice.querySelectorAll<HTMLInputElement>('input[type="radio"][name="agenda-grouping"]')];
  const labIds = radios.map((r) => r.value);
  const show = (g: string): void => {
    applyGrouping(document, g);
    for (const r of radios) r.checked = r.value === g;
  };
  show(groupingFrom(storedGrouping(), labIds));
  choice.hidden = false;
  for (const r of radios) {
    r.addEventListener("change", () => {
      if (!r.checked) return;
      const g = groupingFrom(r.value, labIds);
      show(g);
      writeGrouping(g);
    });
  }
}

function find<T extends Element>(sel: string): T | null {
  return document.querySelector<T>(sel);
}

export function initAgendaPage(): void {
  const list = find<HTMLOListElement>("[data-agenda-list]");
  if (!list) return;
  const p = {
    name: find<HTMLInputElement>("[data-agenda-name]"),
    list,
    empty: find<HTMLElement>("[data-agenda-empty]"),
    heading: find<HTMLElement>("#agenda-talk-title"),
    start: find<HTMLButtonElement>("[data-agenda-start]"),
    end: find<HTMLButtonElement>("[data-agenda-end]"),
    exportButton: find<HTMLButtonElement>("[data-agenda-export]"),
    importInput: find<HTMLInputElement>("[data-agenda-import]"),
    clear: find<HTMLButtonElement>("[data-agenda-clear]"),
    confirm: find<HTMLElement>("[data-agenda-clear-confirm]"),
    confirmYes: find<HTMLButtonElement>("[data-agenda-clear-yes]"),
    confirmCancel: find<HTMLButtonElement>("[data-agenda-clear-cancel]"),
    status: find<HTMLElement>("[data-agenda-status]"),
  };
  if (Object.values(p).some((v) => v === null)) return;
  parts = { ...(p as { [K in keyof typeof p]: NonNullable<(typeof p)[K]> }), note: find<HTMLElement>("[data-agenda-storage-note]"), picks: [...document.querySelectorAll<HTMLInputElement>("input[data-agenda-pick]")] };
  const ui = parts;

  index = readLessonIndex(document);
  storage = viewerStorage();
  const read = readAgenda(storage, index);
  agenda = read.agenda;
  if (!read.remembered) wontRemember();
  initGrouping();
  render();
  if (read.dropped.length > 0) {
    const n = read.dropped.length;
    say(`Dropped ${n} ${n === 1 ? "lesson" : "lessons"} this lab no longer has: ${read.dropped.join(", ")}.`);
    save();
  }

  window.addEventListener("pageshow", (e) => {
    if (e.persisted) reread();
  });
  window.addEventListener("storage", (e) => {
    if (e.key === null || e.key === AGENDA_KEY) reread();
  });
  ui.list.addEventListener("click", onListClick);
  for (const box of ui.picks) {
    box.addEventListener("change", () => onPick(box));
    // Enter ticks a lesson as Space does: the picker is a list to work through by keyboard.
    box.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      box.click();
    });
  }
  ui.name.addEventListener("input", () => {
    const next = rename(agenda, ui.name.value);
    if (next !== agenda) {
      agenda = next;
      save();
    }
  });
  ui.name.addEventListener("change", () => {
    ui.name.value = agenda.name;
  });
  ui.start.addEventListener("click", start);
  ui.end.addEventListener("click", () => {
    change(setActive(agenda, false), "The talk has ended. The agenda is kept.");
    ui.start.focus();
  });
  ui.exportButton.addEventListener("click", exportAgenda);
  // A popup without an opener (R15); the link itself still works without the module.
  find<HTMLAnchorElement>("a[data-agenda-presenter-window]")?.addEventListener("click", (e) => {
    e.preventDefault();
    openPresenterWindow(null);
  });
  ui.importInput.addEventListener("change", () => void importAgenda(ui.importInput));
  ui.clear.addEventListener("click", () => (ui.confirm.hidden ? openConfirm() : closeConfirm(true)));
  ui.confirmCancel.addEventListener("click", () => closeConfirm(true));
  ui.confirmYes.addEventListener("click", () => {
    closeConfirm(true);
    if (agenda.items.length === 0 && agenda.name === "") {
      say("The agenda is already empty.");
      return;
    }
    agenda = emptyAgenda();
    save();
    render();
    say("Cleared the agenda.");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !ui.confirm.hidden) {
      e.preventDefault();
      closeConfirm(true);
    }
  });
}
