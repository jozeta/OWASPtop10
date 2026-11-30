import { Marked } from "marked";
import type { Token } from "marked";
import { DIAGRAM_SRC, commandTargetOf } from "./parse.ts";
import type { CommandTarget } from "./parse.ts";
import { VICTIM_ACTIONS, VictimCommandError, parseVictimCommand } from "../../../packages/trace/src/victim.ts";
import type { VictimCommand } from "../../../packages/trace/src/victim.ts";
import { escapeHtml, raw } from "../html.ts";
import type { SafeHtml } from "../html.ts";

/** The same rule parse.ts uses for the commands it extracts (the info string's first word). */
function commandTarget(lang: string | undefined): CommandTarget | null {
  return commandTargetOf(lang ?? "");
}

// Where a command goes, as its accessible names say it.
const WHERE_NAMES: Record<CommandTarget, string> = {
  victim: "the victim",
  "victim-link": "the Victim pane",
  "victim-mail": "the mailbox",
  "victim-bot": "the victim bot",
  "attacker-terminal": "the attacker terminal",
  "attacker-web": "the attacker's site",
};

// The command figures of the Markdown being rendered: their count, and how many are done. parse()
// is synchronous, so renderMarkdown sets this right before and clears it right after.
let figures: { total: number; done: number; links: number; linksDone: number; bots: number; botsTotal: number } | null = null;

/** The accessible name of a Run button: "Have the victim do this, 2 of 3: <label>" when there are several (CR6). */
function runName(index: number, label: string): string {
  const total = figures?.botsTotal ?? 1;
  return total <= 1 ? `Have the victim do this: ${label}` : `Have the victim do this, ${index + 1} of ${total}: ${label}`;
}

/** The accessible name of an "Open in Victim" button: "Open link 2 of 3 in the Victim pane". */
function linkName(): string {
  const f = figures ?? { links: 1, linksDone: 0 };
  f.linksDone++;
  return f.links <= 1 ? "Open link in the Victim pane" : `Open link ${f.linksDone} of ${f.links} in the Victim pane`;
}

function commandNames(where: CommandTarget): { figure: string; copy: string; send: string } {
  const place = WHERE_NAMES[where];
  const f = figures ?? { total: 1, done: 0 };
  f.done++;
  // One command: "Copy command". Several: say which one and where it goes, so each name is unique.
  if (f.total <= 1) return { figure: `Command for ${place}`, copy: "Copy command", send: "Send command to the attacker terminal" };
  const n = `${f.done} of ${f.total}`;
  return { figure: `Command ${n}, for ${place}`, copy: `Copy command ${n}, for ${place}`, send: `Send command ${n} to the attacker terminal` };
}

const SAFE_HREF = /^(https?:\/\/|\/|#|mailto:)/i;

const marked = new Marked({
  gfm: true,
  renderer: {
    // Raw HTML in lesson prose (block or inline) is shown as text, never emitted.
    html({ text }) {
      return escapeHtml(text);
    },
    code({ text, lang }) {
      const where = commandTarget(lang);
      if (where === null) return `<pre><code>${escapeHtml(text)}</code></pre>\n`;
      const names = commandNames(where);
      if (where === "victim-link") {
        const n = linkName();
        return (
          `<figure class="cmd" data-where="victim-link" aria-label="${escapeHtml(names.figure)}"><pre><code>${escapeHtml(text)}</code></pre>` +
          `<figcaption><button type="button" data-copy aria-label="${escapeHtml(names.copy)}">Copy</button> ` +
          `<button type="button" data-open-victim aria-label="${escapeHtml(n)}">Open in Victim</button></figcaption></figure>\n`
        );
      }
      if (where === "victim-mail") {
        // The parser has checked the text (one of the mailbox addresses); it is escaped here all the same.
        // data-open-victim, as a victim-link's: the client opens the mailbox's sign-in on the mail origin.
        const open = `Open the mailbox ${text} in the Victim pane`;
        return (
          `<figure class="cmd" data-where="victim-mail" aria-label="${escapeHtml(names.figure)}"><pre><code>${escapeHtml(text)}</code></pre>` +
          `<figcaption><button type="button" data-copy aria-label="${escapeHtml(names.copy)}">Copy</button> ` +
          `<button type="button" data-open-victim aria-label="${escapeHtml(open)}">Open in Victim</button></figcaption></figure>\n`
        );
      }
      if (where === "attacker-web") {
        // The parser has checked the text (csrf/<page> or phish/<page>); it is escaped here all the same.
        const open = `Open the attacker's page ${text} in the Victim pane`;
        return (
          `<figure class="cmd" data-where="attacker-web" aria-label="${escapeHtml(names.figure)}"><pre><code>${escapeHtml(text)}</code></pre>` +
          `<figcaption><button type="button" data-copy aria-label="${escapeHtml(names.copy)}">Copy</button> ` +
          `<button type="button" data-open-attacker aria-label="${escapeHtml(open)}">Open in Victim</button></figcaption></figure>\n`
        );
      }
      if (where === "victim-bot") {
        let command: VictimCommand;
        try {
          command = parseVictimCommand(text);
        } catch (e) {
          if (!(e instanceof VictimCommandError)) throw e;
          return `<pre><code>${escapeHtml(text)}</code></pre>\n`; // the parser refuses such a lesson; never act on it
        }
        const label = VICTIM_ACTIONS[command.action].label;
        const index = figures ? figures.bots++ : 0;
        const path = command.path === undefined ? "" : ` <code>${escapeHtml(command.path)}</code>`;
        return (
          `<figure class="cmd" data-where="victim-bot" aria-label="${escapeHtml(names.figure)}">` +
          `<p class="cmd-bot">${escapeHtml(label)}${path}</p>` +
          `<figcaption><button type="button" data-run-victim data-index="${index}" aria-label="${escapeHtml(runName(index, label))}">Run</button>` +
          `<p data-run-status role="status" aria-live="polite"></p></figcaption></figure>\n`
        );
      }
      const send = where === "attacker-terminal" ? ` <button type="button" data-send aria-label="${escapeHtml(names.send)}">Send</button>` : "";
      return (
        `<figure class="cmd" data-where="${where}" aria-label="${escapeHtml(names.figure)}"><pre><code>${escapeHtml(text)}</code></pre>` +
        `<figcaption><button type="button" data-copy aria-label="${escapeHtml(names.copy)}">Copy</button>${send}</figcaption></figure>\n`
      );
    },
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      return SAFE_HREF.test(href) ? `<a href="${escapeHtml(href)}">${text}</a>` : text;
    },
    // Only a self-hosted diagram becomes an image (parse.ts refuses any other source); its title is never used.
    image({ href, text }) {
      if (!DIAGRAM_SRC.test(href)) return escapeHtml(text);
      return `<img class="lesson-diagram" src="${escapeHtml(href)}" alt="${escapeHtml(text)}" decoding="async">`;
    },
  },
});

function countCommands(tokens: Token[]): { total: number; links: number; botsTotal: number } {
  let total = 0;
  let links = 0;
  let botsTotal = 0;
  marked.walkTokens(tokens, (t) => {
    if (t.type !== "code") return;
    const where = commandTarget((t as { lang?: string }).lang);
    if (where !== null) total++;
    if (where === "victim-link") links++;
    if (where === "victim-bot") botsTotal++;
  });
  return { total, links, botsTotal };
}

/** Renders lesson Markdown. The result is trusted: everything not authored as Markdown syntax is escaped. */
export function renderMarkdown(markdown: string): SafeHtml {
  const tokens = marked.lexer(markdown);
  figures = { ...countCommands(tokens), done: 0, linksDone: 0, bots: 0 };
  try {
    return raw(marked.parser(tokens));
  } finally {
    figures = null;
  }
}
