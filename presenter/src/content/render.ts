import { Marked } from "marked";
import type { Token } from "marked";
import { commandTargetOf } from "./parse.ts";
import type { CommandTarget } from "./parse.ts";
import { escapeHtml, raw } from "../html.ts";
import type { SafeHtml } from "../html.ts";

/** The same rule parse.ts uses for the commands it extracts (the info string's first word). */
function commandTarget(lang: string | undefined): CommandTarget | null {
  return commandTargetOf(lang ?? "");
}

// Where a command goes, as its accessible names say it.
const WHERE_NAMES: Record<CommandTarget, string> = {
  victim: "the victim",
  "attacker-terminal": "the attacker terminal",
  "attacker-web": "the attacker's site",
};

// The command figures of the Markdown being rendered: their count, and how many are done. parse()
// is synchronous, so renderMarkdown sets this right before and clears it right after.
let figures: { total: number; done: number } | null = null;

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
    image({ text }) {
      return escapeHtml(text);
    },
  },
});

function countCommands(tokens: Token[]): number {
  let n = 0;
  marked.walkTokens(tokens, (t) => {
    if (t.type === "code" && commandTarget((t as { lang?: string }).lang) !== null) n++;
  });
  return n;
}

/** Renders lesson Markdown. The result is trusted: everything not authored as Markdown syntax is escaped. */
export function renderMarkdown(markdown: string): SafeHtml {
  const tokens = marked.lexer(markdown);
  figures = { total: countCommands(tokens), done: 0 };
  try {
    return raw(marked.parser(tokens));
  } finally {
    figures = null;
  }
}
