// Present this chain (/chains/<id>): writes the chain as the started talk (each lesson once, in Vulnerable), then the
// chain marker, resets each of the chain's systems once, and opens chapter 1's Demo on the stage (agenda-bar.ts's
// startPreparedTalk, P-F9). Over a different, non-empty agenda it asks first (S-5), in an in-page alertdialog like the
// Agenda page's Clear. Texts only through textContent.
import { readAgenda } from "./agenda-model.ts";
import { FORGETFUL_START, setAgendaStatus, startPreparedTalk } from "./agenda-bar.ts";
import { firstMove } from "./agenda-nav.ts";
import { announce } from "./announce.ts";
import { chainAgenda, chainResets, replacesTalk, writeChain } from "./chain-model.ts";
import type { ChainEntry } from "./chain-model.ts";
import type { Agenda } from "./agenda-model.ts";
import { readChainIndex } from "./chain-index.ts";
import { readLessonIndex } from "./lesson-index.ts";
import { viewerStorage } from "./shortcut-setting.ts";

/** The chain names a lesson this lab doesn't have, or one without Vulnerable: the index and the content disagree. */
const UNAVAILABLE = "This chain can't be presented: one of its lessons isn't in this lab.";

interface Parts {
  button: HTMLButtonElement;
  confirm: HTMLElement;
  title: HTMLElement;
  yes: HTMLButtonElement;
  cancel: HTMLButtonElement;
}

let parts: Parts | null = null;
/** The chain the open confirmation would present. */
let pending: { chain: ChainEntry; agenda: Agenda } | null = null;

function closeConfirm(returnFocus: boolean): void {
  if (!parts) return;
  parts.confirm.hidden = true;
  parts.button.setAttribute("aria-expanded", "false");
  pending = null;
  if (returnFocus) parts.button.focus();
}

function openConfirm(current: Agenda, chain: ChainEntry, agenda: Agenda): void {
  if (!parts) return;
  pending = { chain, agenda };
  parts.title.textContent = current.name === "" ? "Replace your talk with this chain?" : `Replace your talk “${current.name}” with this chain?`;
  parts.confirm.hidden = false;
  parts.button.setAttribute("aria-expanded", "true");
  // Never the destructive button first, as Clear's and Reset's confirmations.
  parts.cancel.focus();
}

function go(chain: ChainEntry, agenda: Agenda): void {
  const index = readLessonIndex(document);
  const first = firstMove(agenda, index, true);
  if (first === null) return setAgendaStatus(UNAVAILABLE);
  const storage = viewerStorage();
  void startPreparedTalk(agenda, first, chainResets(chain, index), () => {
    writeChain(storage, chain.id);
  });
}

function present(id: string): void {
  const index = readLessonIndex(document);
  const chain = readChainIndex(document).find((c) => c.id === id);
  const agenda = chain ? chainAgenda(chain, index) : null;
  if (!chain || agenda === null) {
    setAgendaStatus(UNAVAILABLE);
    announce(UNAVAILABLE);
    return;
  }
  const read = readAgenda(viewerStorage(), index);
  if (!read.remembered) {
    setAgendaStatus(FORGETFUL_START);
    return;
  }
  if (replacesTalk(read.agenda, agenda)) return openConfirm(read.agenda, chain, agenda);
  go(chain, agenda);
}

export function initChainStart(): void {
  const button = document.querySelector<HTMLButtonElement>("button[data-chain-start]");
  const confirm = document.querySelector<HTMLElement>("[data-chain-replace]");
  const title = document.querySelector<HTMLElement>("[data-chain-replace-title]");
  const yes = document.querySelector<HTMLButtonElement>("button[data-chain-replace-yes]");
  const cancel = document.querySelector<HTMLButtonElement>("button[data-chain-replace-cancel]");
  const id = button?.dataset["chainStart"];
  if (!button || !confirm || !title || !yes || !cancel || id === undefined) return;
  parts = { button, confirm, title, yes, cancel };
  const ui = parts;
  ui.button.addEventListener("click", () => (ui.confirm.hidden ? present(id) : closeConfirm(true)));
  ui.cancel.addEventListener("click", () => closeConfirm(true));
  ui.yes.addEventListener("click", () => {
    const p = pending;
    closeConfirm(true);
    if (p) go(p.chain, p.agenda);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !ui.confirm.hidden) {
      e.preventDefault();
      closeConfirm(true);
    }
  });
}
