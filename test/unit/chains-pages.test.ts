// The Chains pages (/chains, /chains/<id>) and the hidden chain index on lesson pages, over the real content.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import { CHAINS_DIR, loadCatalog } from "../../presenter/src/content/load.ts";
import { loadChains } from "../../presenter/src/content/chains.ts";
import type { Chain } from "../../presenter/src/content/chains.ts";
import { CHAIN_ORDER, chainIndex, chainView, orderChains } from "../../presenter/src/views/chains.ts";
import { listen, makeDeps, VARS } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

const CONTENT = fileURLToPath(new URL("../../content", import.meta.url));
const catalog = await loadCatalog(CONTENT, VARS);
const chains = await loadChains(`${CONTENT}/${CHAINS_DIR}`, catalog);

let deps: Deps;
let srv: Running;
let probed: Array<readonly string[] | undefined> = [];
let llmUp = true;

before(async () => {
  deps = await makeDeps({
    catalog,
    chains,
    health: async (names) => {
      probed.push(names);
      return { shop: true, portal: true, intranet: true, attacker: true, llm: llmUp };
    },
  });
  srv = await listen(createPublicApp(deps));
});
after(() => srv.close());

async function get(path: string): Promise<{ status: number; body: string }> {
  const r = await fetch(srv.base + path);
  return { status: r.status, body: await r.text() };
}

function noScripts(body: string): void {
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(body), "no inline scripts");
  assert.equal(body.match(/<script/g)?.length, 1, "only the module");
  assert.doesNotMatch(body, /\son[a-z]+=/i, "no inline handlers");
  assert.ok(!/ style=/.test(body), "no inline styles");
}

test("chains are shown in the order T1-C1 rules, any other after them", () => {
  assert.deepEqual(CHAIN_ORDER, ["reused-password", "insider-to-hr", "inside-the-network"]);
  assert.deepEqual(orderChains(chains).map((c) => c.id), ["reused-password", "insider-to-hr", "inside-the-network"]);
  const extra = { ...chains[0]!, id: "zz-extra" };
  assert.deepEqual(orderChains([extra, ...chains]).map((c) => c.id), ["reused-password", "insider-to-hr", "inside-the-network", "zz-extra"]);
});

test("the nav links Labs, Agenda, Chains and About, in that order, on every page", async () => {
  for (const p of ["/", "/agenda", "/chains", "/chains/inside-the-network", "/v/ssrf-port-scan", "/nope"]) {
    const { body } = await get(p);
    assert.match(body, /<a href="\/">Labs<\/a><a href="\/agenda">Agenda<\/a><a href="\/chains">Chains<\/a><a href="\/about">About<\/a>/, p);
  }
});

test("/chains lists every chain with its summary, chapter count and a link to its page", async () => {
  const { status, body } = await get("/chains");
  assert.equal(status, 200);
  assert.match(body, /<title>Chains · The Broken Lab<\/title>/);
  assert.match(body, /<h1[^>]*>Breach chains<\/h1>/);
  const links = [...body.matchAll(/<a class="chain-link" href="\/chains\/([a-z-]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(links, [
    ["reused-password", "One leaked table"],
    ["insider-to-hr", "A sprayed password reads the salary list"],
    ["inside-the-network", "From one webhook form to the cache"],
  ]);
  assert.match(body, />5 chapters</);
  assert.match(body, />3 chapters</);
  noScripts(body);
});

test("a chain's page: its chapters with lesson links, handoffs and story, The breach, Present this chain and its dialog", async () => {
  const { status, body } = await get("/chains/inside-the-network");
  assert.equal(status, 200);
  assert.match(body, /<title>From one webhook form to the cache · The Broken Lab<\/title>/);
  assert.match(body, /<h1[^>]*>From one webhook form to the cache<\/h1>/);
  const chapters = [...body.matchAll(/<li class="chain-chapter" data-chapter="(\d)">/g)].map((m) => m[1]);
  assert.deepEqual(chapters, ["1", "2", "3"]);
  assert.match(body, /Chapter 1<\/span> A webhook test that answers too much/);
  assert.match(body, /<a class="chain-lesson" href="\/v\/ssrf-port-scan">/);
  assert.match(body, /<a class="chain-lesson" href="\/v\/ssrf-link-preview">/);
  // Handoffs: the value as code and where it comes from; chapter 1 has none.
  assert.match(body, /Carries <code>admin\.nordvik\.internal<\/code> from chapter 1/);
  assert.match(body, /Carries <code>6379<\/code> from chapter 1/);
  // Story text with backticks as code.
  assert.match(body, /The scan found a web server at <code>admin\.nordvik\.internal<\/code>\./);
  assert.match(body, /<h2[^>]*>The breach<\/h2>/);
  // The chapters have their own h2, so their h3s don't sit under "Present this chain" in the outline.
  assert.match(body, /<h2 id="chain-chapters-title"[^>]*>Chapters<\/h2>\s*<ol class="chain-chapters" aria-labelledby="chain-chapters-title">/);
  assert.doesNotMatch(body, /aria-label="Chapters"/);
  assert.match(body, /Three chapters, two forms/);
  // Fix lines.
  assert.match(body, /Fix: Send test events only to the registered integration, <code>hooks\.ledgerly\.example<\/code>/);
  // What Present this chain does, with the targets it resets.
  // It usually presents at once: no expanded state until its dialog opens (the client adds it then).
  assert.match(body, /<button type="button" class="btn" data-chain-start="inside-the-network">Present this chain<\/button>/);
  assert.match(body, /resets the customer portal first/);
  assert.match(body, /<div [^>]*role="alertdialog"[^>]*aria-labelledby="chain-replace-title"[^>]*aria-describedby="chain-replace-text"[^>]*data-chain-replace[^>]*hidden>/);
  assert.match(body, /<p [^>]*data-agenda-status[^>]*role="status"/);
  assert.match(body, /<ol hidden data-lesson-index>/);
  assert.match(body, /<ol hidden data-chain-index>/);
  // No optional service: no services line.
  assert.doesNotMatch(body, /data-chain-services/);
  noScripts(body);
});

test("a chain whose lessons need the language model probes it and names it; when it's down, one start command", async () => {
  llmUp = true;
  probed = [];
  let { body } = await get("/chains/reused-password");
  assert.deepEqual(probed, [["llm"]]);
  assert.match(body, /<p class="chain-services" data-chain-services="up">Needs the language model: running\.<\/p>/);
  assert.match(body, /resets the shop and the customer portal first/);
  llmUp = false;
  ({ body } = await get("/chains/insider-to-hr"));
  assert.match(body, /<div class="chain-services" data-chain-services="down">/);
  assert.match(body, /The language model isn&#39;t running\./);
  assert.match(body, /<code>docker compose --profile ai up -d llm<\/code>/);
  llmUp = true;
  // A chain that needs nothing probes nothing.
  probed = [];
  await get("/chains/inside-the-network");
  assert.deepEqual(probed, []);
});

test("an unknown or malformed chain id is the plain 404", async () => {
  for (const p of ["/chains/nope-chain", "/chains/Inside", "/chains/__proto__", "/chains/inside-the-network/x"]) {
    const { status, body } = await get(p);
    assert.equal(status, 404, p);
    assert.match(body, /<h1>Not found<\/h1>/);
  }
});

test("every lesson page carries the hidden chain index: every chain, its chapters in order", async () => {
  for (const p of ["/v/ssrf-port-scan", "/v/sqli-auth-bypass?step=2", "/presenter-window?lesson=ssrf-port-scan", "/presenter-window"]) {
    const { body } = await get(p);
    const m = body.match(/<ol hidden data-chain-index>(.*?)<\/ol><\/li><\/ol>/s);
    assert.ok(m, p);
    const rows = [...m[0].matchAll(/<li data-chain="([a-z-]+)" data-title="([^"]+)">/g)].map((x) => x[1]);
    assert.deepEqual(rows, ["reused-password", "insider-to-hr", "inside-the-network"], p);
  }
  const { body } = await get("/v/ssrf-port-scan");
  assert.match(body, /<li data-chain="inside-the-network" data-title="From one webhook form to the cache"><ol><li data-n="1" data-lesson="ssrf-port-scan"><\/li><li data-n="2" data-lesson="ssrf-link-preview"><\/li><li data-n="3" data-lesson="ssrf-gopher-redis"><\/li><\/ol><\/li>/);
});

test("chain text holding markup is escaped on the chain page and in the index", () => {
  const evil: Chain = { ...chains.find((c) => c.id === "inside-the-network")!, title: 'Bold <b>move</b> & "quote"', summary: "<img src=x>", breach: "<script>x</script>" };
  const page = chainView(evil, { catalog, config: deps.config, servicesDown: [], servicesUp: [] }).__html;
  assert.doesNotMatch(page, /<b>|<img|<script>/);
  assert.match(page, /Bold &lt;b&gt;move&lt;\/b&gt; &amp; &quot;quote&quot;/);
  assert.doesNotMatch(chainIndex([evil]).__html, /<b>/);
});

test("no chains: /chains says so and lesson pages carry an empty index", async () => {
  const none = await listen(createPublicApp(await makeDeps({ catalog })));
  try {
    const body = await (await fetch(`${none.base}/chains`)).text();
    assert.match(body, /No chains yet\./);
    const lesson = await (await fetch(`${none.base}/v/ssrf-port-scan`)).text();
    assert.match(lesson, /<ol hidden data-chain-index><\/ol>/);
  } finally {
    await none.close();
  }
});
