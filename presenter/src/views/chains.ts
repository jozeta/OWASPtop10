import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import type { Config, OptionalService } from "../config.ts";
import type { CatalogEntry } from "../content/load.ts";
import type { Chain, Chapter } from "../content/chains.ts";
import { keyShortcut, startCommand, withInlineCode } from "./variant.ts";

/** The display order (T1-C1): the chains load in file-name order; any chain not named here follows, in that order. */
export const CHAIN_ORDER: readonly string[] = ["reused-password", "insider-to-hr", "inside-the-network"];

export function orderChains(chains: readonly Chain[]): Chain[] {
  const rank = (c: Chain): number => {
    const i = CHAIN_ORDER.indexOf(c.id);
    return i === -1 ? CHAIN_ORDER.length : i;
  };
  // A stable sort keeps the loaded order among the unnamed ones.
  return [...chains].sort((a, b) => rank(a) - rank(b));
}

/**
 * The hidden chain index (P-F7): every chain, with its chapters' lessons in order, on lesson pages, the presenter
 * window and the chain pages. The marker is the viewer's own (localStorage), so the server can't know the active chain:
 * the client (client/chain-index.ts, chain-model.ts's chainFor) picks it.
 */
export function chainIndex(chains: readonly Chain[]): SafeHtml {
  return html`<ol hidden data-chain-index>${chains.map((c) => html`<li data-chain="${c.id}" data-title="${c.title}"><ol>${c.chapters.map((ch) => html`<li data-n="${ch.n}" data-lesson="${ch.lessonId}"></li>`)}</ol></li>`)}</ol>`;
}

const chapters = (n: number): string => `${n} ${n === 1 ? "chapter" : "chapters"}`;

/** "a", "a and b", "a, b and c". */
function listed(words: readonly string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

function lessonOf(catalog: CatalogEntry[], id: string): { entry: CatalogEntry; title: string; target: string } | null {
  for (const entry of catalog) {
    const v = entry.variants.find((x) => x.meta.id === id);
    if (v) return { entry, title: v.meta.title, target: v.meta.target };
  }
  return null;
}

/** The optional services a chain's lessons need (`needs:`), each once, in chapter order. */
export function chainNeeds(chain: Chain, catalog: CatalogEntry[], config: Config): OptionalService[] {
  const names: string[] = [];
  for (const ch of chain.chapters) {
    for (const entry of catalog) {
      const v = entry.variants.find((x) => x.meta.id === ch.lessonId);
      for (const n of v?.meta.needs ?? []) if (!names.includes(n)) names.push(n);
    }
  }
  return names.flatMap((n) => config.optional.filter((o) => o.name === n));
}

/** The targets a chain uses, as their labels, in chapter order: Present this chain resets each of them. */
function targetLabels(chain: Chain, catalog: CatalogEntry[], config: Config): string[] {
  const labels: string[] = [];
  for (const ch of chain.chapters) {
    const t = lessonOf(catalog, ch.lessonId)?.target;
    const label = config.services.find((s) => s.name === t)?.label ?? t;
    if (label !== undefined && !labels.includes(label)) labels.push(label);
  }
  return labels;
}

/** The Chains page (/chains): every chain, its summary and a link to its page. */
export function chainsView(chains: readonly Chain[]): SafeHtml {
  const list = chains.length === 0
    ? html`<p class="chains-empty">No chains yet.</p>`
    : html`<ol class="chains-list">${chains.map((c) => html`<li class="chain-card">
<h2 class="chain-card-title"><a class="chain-link" href="/chains/${c.id}">${c.title}</a></h2>
<p class="chain-card-summary">${c.summary}</p>
<p class="chain-card-meta">${chapters(c.chapters.length)}</p>
</li>`)}</ol>`;
  return html`<section class="page chains" aria-labelledby="chains-title">
<header class="chains-head">
<h1 id="chains-title">Breach chains</h1>
<p class="lead">One flaw rarely makes a breach. A chain presents lessons as one attack on Nordvik, each chapter starting where the last one ended. Open a chain to see its chapters and present it as a talk.</p>
</header>
${list}
</section>`;
}

export interface ChainViewData {
  catalog: CatalogEntry[];
  config: Config;
  /** The optional services the chain's lessons need that didn't answer their health check, and those that did. */
  servicesDown: readonly OptionalService[];
  servicesUp: readonly OptionalService[];
  /** The hidden indexes the client reads (rendered once at start; left out in view tests). */
  lessonIndex?: SafeHtml;
  chainIndex?: SafeHtml;
}

/** The services line (S-6, P-F17): what the chain needs, and one command that starts whatever is down. */
function services(down: readonly OptionalService[], up: readonly OptionalService[]): SafeHtml | string {
  if (down.length === 0 && up.length === 0) return "";
  if (down.length === 0) return html`<p class="chain-services" data-chain-services="up">Needs the ${listed(up.map((o) => o.label))}: running.</p>`;
  const what = listed(down.map((o) => `the ${o.label}`));
  const command = startCommand(down.map((o) => o.name), down.flatMap((o) => (o.profile === undefined ? [] : [o.profile])));
  return html`<div class="chain-services" data-chain-services="down">
<p class="chain-services-title">${what.charAt(0).toUpperCase()}${what.slice(1)} ${down.length > 1 ? "aren't" : "isn't"} running.</p>
<p>A chapter of this chain needs ${down.length > 1 ? "them" : "it"}. Start ${down.length > 1 ? "them" : "it"} from the project folder before the talk:</p>
<figure class="cmd" data-where="host" aria-label="Command to start ${what}"><pre><code>${command}</code></pre><figcaption><button type="button" data-copy aria-label="Copy command">Copy</button></figcaption></figure>
</div>`;
}

function chapterItem(ch: Chapter, chain: Chain, catalog: CatalogEntry[]): SafeHtml {
  const lesson = lessonOf(catalog, ch.lessonId);
  const handoff = handoffLine(ch, chain, "chain-handoff");
  return html`<li class="chain-chapter" data-chapter="${ch.n}">
<h3 class="chain-chapter-title"><span class="chain-chapter-n">Chapter ${ch.n}</span> ${ch.title}</h3>
<p class="chain-chapter-lesson"><a class="chain-lesson" href="/v/${ch.lessonId}">${lesson?.title ?? ch.lessonId}</a>${lesson ? html` <span class="chain-chapter-cat">${lesson.entry.label} ${lesson.entry.name}</span>` : ""}</p>
${handoff}<p class="chain-story">${withInlineCode(ch.story)}</p>
<p class="chain-fix">Fix: ${withInlineCode(ch.fix)}</p>
</li>`;
}

/** A chain's page (/chains/<id>): its chapters, The breach, and Present this chain (client/chain-start.ts). */
export function chainView(chain: Chain, d: ChainViewData): SafeHtml {
  const targets = listed(targetLabels(chain, d.catalog, d.config).map((t) => `the ${t}`));
  return html`<section class="page chain" aria-labelledby="chain-title" data-chain-page="${chain.id}">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/chains">Breach chains</a><span class="crumb-here">${chapters(chain.chapters.length)}</span></nav>
<header class="chain-head">
<h1 id="chain-title">${chain.title}</h1>
<p class="lead">${chain.summary}</p>
</header>
<section class="chain-present" aria-labelledby="chain-present-title">
<h2 id="chain-present-title" class="lg-sr-only">Present this chain</h2>
<p class="chain-present-text">Present this chain makes it your talk, every lesson in Vulnerable, resets ${targets} first, and opens chapter 1 on the stage. N moves to the next chapter.</p>
${services(d.servicesDown, d.servicesUp)}
<div class="agenda-actions"><button type="button" class="btn" data-chain-start="${chain.id}">Present this chain</button></div>
<div class="reset-confirm agenda-confirm" id="chain-replace-confirm" role="alertdialog" aria-labelledby="chain-replace-title" aria-describedby="chain-replace-text" data-chain-replace hidden>
<p class="reset-title" id="chain-replace-title" data-chain-replace-title>Replace your talk with this chain?</p>
<p id="chain-replace-text">Your agenda's name, lessons and modes give way to this chain's chapters. Export the agenda first on the Agenda page to keep a copy.</p>
<div class="reset-actions"><button type="button" class="btn btn-danger" data-chain-replace-yes>Replace it</button><button type="button" class="btn btn-quiet" data-chain-replace-cancel>Cancel</button></div>
</div>
<p class="agenda-status" data-agenda-status role="status" aria-live="polite"></p>
</section>
<h2 id="chain-chapters-title" class="lg-sr-only">Chapters</h2>
<ol class="chain-chapters" aria-labelledby="chain-chapters-title">${chain.chapters.map((ch) => chapterItem(ch, chain, d.catalog))}</ol>
<section class="chain-breach" aria-labelledby="chain-breach-title">
<h2 id="chain-breach-title">The breach</h2>
<p>${withInlineCode(chain.breach)}</p>
</section>
${d.lessonIndex ?? ""}${d.chainIndex ?? ""}
</section>`;
}

/** The handoff line of a chapter: "Carries <value> from chapter k" (P-F4: the from lesson is an earlier chapter's, by its number). */
function handoffLine(ch: Chapter, chain: Chain, cls: string): SafeHtml | string {
  const from = chain.chapters.find((c) => c.lessonId === ch.handoff?.from)?.n;
  return ch.handoff && from !== undefined ? html`<p class="${cls}">Carries <code>${ch.handoff.value}</code> from chapter ${from}</p>` : "";
}

/**
 * The stage's chain slides for one lesson (Task 3, P-F7): for every chain that holds the lesson, its chapter slide
 * (`data-guide-chapter`, shown before the intro), and on the chain's last chapter its breach slide (`data-guide-breach`,
 * after the recap). Layers over the stage's card like the recap, hidden: the client (guide.ts) shows the talk's chain
 * only. The chapter's notes are not here: they are the presenter window's (R11).
 */
export function chainStageSlides(chains: readonly Chain[], catalog: CatalogEntry[], lessonId: string): SafeHtml | string {
  const out: SafeHtml[] = [];
  for (const chain of chains) {
    const ch = chain.chapters.find((c) => c.lessonId === lessonId);
    if (!ch) continue;
    const of = `Chapter ${ch.n} of ${chain.chapters.length}`;
    out.push(html`<div class="stage-chain stage-chapter" data-guide-chapter="${chain.id}" role="region" aria-label="${of}" tabindex="0" hidden><div class="stage-chain-inner"><p class="stage-kicker">${of}</p><p class="stage-chain-name">${chain.title}</p><h2 class="stage-chain-title">${ch.title}</h2><p class="stage-chain-story">${withInlineCode(ch.story)}</p>${handoffLine(ch, chain, "stage-chain-handoff")}</div></div>`);
    if (ch.n !== chain.chapters.length) continue;
    const rows = chain.chapters.map((c) => {
      const lesson = lessonOf(catalog, c.lessonId);
      return html`<li class="stage-breach-row" data-chapter="${c.n}"><span class="stage-breach-n">${c.n}</span><span class="stage-breach-flaw"><span class="stage-breach-cat">${lesson?.entry.label ?? ""}</span> ${lesson?.title ?? c.lessonId}</span><span class="stage-breach-fix"><span class="stage-breach-fix-label">Fix:</span> ${withInlineCode(c.fix)}</span></li>`;
    });
    out.push(html`<div class="stage-chain stage-breach" data-guide-breach="${chain.id}" role="region" aria-label="The breach" tabindex="0" hidden><div class="stage-chain-inner"><p class="stage-kicker">The breach</p><h2 class="stage-chain-title">${chain.title}</h2><p class="stage-chain-story">${withInlineCode(chain.breach)}</p><ol class="stage-breach-rows">${rows}</ol><div class="stage-breach-foot"><p class="stage-breach-close">Any one of these fixes breaks the chain.</p><p class="stage-next-lesson stage-chain-actions"><button type="button" class="btn stage-next-lesson-button" data-guide-end-talk${keyShortcut("N")}>End of the talk</button></p></div></div></div>`);
  }
  return out.length === 0 ? "" : html`${out}`;
}
