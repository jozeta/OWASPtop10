import { Marked } from "marked";
import { COMMAND_TARGETS } from "./parse.ts";
import type { CommandTarget } from "./parse.ts";
import { escapeHtml, raw } from "../html.ts";
import type { SafeHtml } from "../html.ts";

function commandTarget(lang: string | undefined): CommandTarget | null {
  const word = (lang ?? "").trim().split(/\s+/)[0] ?? "";
  return (COMMAND_TARGETS as readonly string[]).includes(word) ? (word as CommandTarget) : null;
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
      const send = where === "attacker-terminal" ? ` <button type="button" data-send>Send</button>` : "";
      return (
        `<figure class="cmd" data-where="${where}"><pre><code>${escapeHtml(text)}</code></pre>` +
        `<figcaption><button type="button" data-copy>Copy</button>${send}</figcaption></figure>\n`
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

/** Renders lesson Markdown. The result is trusted: everything not authored as Markdown syntax is escaped. */
export function renderMarkdown(markdown: string): SafeHtml {
  return raw(marked.parse(markdown, { async: false }));
}
