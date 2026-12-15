import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHAIN_KEY, chainAgenda, chainEntries, chainFor, chainResets, chapterAt, clearChain, readChain, replacesTalk, writeChain,
} from "../../presenter/client/chain-model.ts";
import type { ChainEntry } from "../../presenter/client/chain-model.ts";
import type { Agenda, IndexEntry, LessonIndex } from "../../presenter/client/agenda-model.ts";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAINS_DIR, loadCatalog } from "../../presenter/src/content/load.ts";
import { loadChains } from "../../presenter/src/content/chains.ts";
import { VARS } from "../helpers/presenter.ts";

const CONTENT = fileURLToPath(new URL("../../content", import.meta.url));

const entry = (id: string, target: string, over: Partial<IndexEntry> = {}): IndexEntry => ({
  id, title: `Title of ${id}`, category: "A10", categoryName: "SSRF", target, targetLabel: target === "portal" ? "customer portal" : target,
  places: [], modes: ["vulnerable", "naive", "fixed"], stage: true, resetBefore: false, ...over,
});
const INDEX: LessonIndex = new Map(
  [
    entry("ssrf-port-scan", "portal"),
    entry("ssrf-link-preview", "portal"),
    entry("ssrf-gopher-redis", "portal", { resetBefore: true }),
    entry("sqli-union-enumeration", "shop"),
    entry("md5-unsalted", "shop"),
    entry("fail-open-authorization", "portal", { resetBefore: true }),
    entry("password-spraying", "intranet", { resetBefore: true }),
    entry("rag-hr-leak", "portal"),
    entry("fixed-only", "portal", { modes: ["naive", "fixed"] }),
  ].map((e) => [e.id, e]),
);
const NETWORK: ChainEntry = { id: "inside-the-network", title: "From one webhook form to the cache", lessons: ["ssrf-port-scan", "ssrf-link-preview", "ssrf-gopher-redis"] };
const LEAKED: ChainEntry = { id: "reused-password", title: "One leaked table", lessons: ["sqli-union-enumeration", "md5-unsalted", "fail-open-authorization"] };
const CHAINS = [LEAKED, NETWORK];

/** A Storage double: a Map, or one that throws on every access. */
function store(throws = false): Storage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  const guard = () => {
    if (throws) throw new DOMException("blocked", "SecurityError");
  };
  return {
    map,
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => (guard(), map.get(k) ?? null),
    setItem: (k: string, v: string) => (guard(), void map.set(k, v)),
    removeItem: (k: string) => (guard(), void map.delete(k)),
  };
}

const talkOf = (c: ChainEntry, active = true): Agenda => ({ name: c.title, items: c.lessons.map((id) => ({ id, modes: ["vulnerable"] })), active });

test("the marker is {v:1,id} under owasptop10.chain; anything else reads as no marker", () => {
  const s = store();
  assert.equal(readChain(s), null);
  assert.equal(writeChain(s, "inside-the-network"), true);
  assert.equal(s.map.get(CHAIN_KEY), '{"v":1,"id":"inside-the-network"}');
  assert.equal(readChain(s), "inside-the-network");
  for (const bad of ["nope", "[]", "null", '{"v":2,"id":"inside-the-network"}', '{"v":1}', '{"v":1,"id":"Bad Id"}', '{"v":1,"id":"inside-the-network","x":1}', `{"v":1,"id":"${"a".repeat(80)}"}`]) {
    s.map.set(CHAIN_KEY, bad);
    assert.equal(readChain(s), null, bad);
  }
  clearChain(s);
  assert.equal(s.map.has(CHAIN_KEY), false);
  assert.equal(writeChain(s, "Not An Id"), false);
  assert.equal(s.map.has(CHAIN_KEY), false);
});

test("storage that throws or is missing: no marker, writes report false, nothing throws", () => {
  const s = store(true);
  assert.equal(readChain(s), null);
  assert.equal(writeChain(s, "inside-the-network"), false);
  assert.doesNotThrow(() => clearChain(s));
  assert.equal(readChain(null), null);
  assert.equal(writeChain(null, "inside-the-network"), false);
  assert.doesNotThrow(() => clearChain(null));
});

test("chainFor honours the marker only while the active agenda is that chain's lessons in order", () => {
  assert.equal(chainFor(talkOf(NETWORK), CHAINS, "inside-the-network"), NETWORK);
  // Modes don't matter: the presenter may turn Fixed on for a chapter.
  const withFixed: Agenda = { ...talkOf(NETWORK), items: talkOf(NETWORK).items.map((it) => ({ ...it, modes: ["vulnerable", "fixed"] })) };
  assert.equal(chainFor(withFixed, CHAINS, "inside-the-network"), NETWORK);
  // No marker, another chain's marker, an unknown marker.
  assert.equal(chainFor(talkOf(NETWORK), CHAINS, null), null);
  assert.equal(chainFor(talkOf(NETWORK), CHAINS, "reused-password"), null);
  assert.equal(chainFor(talkOf(NETWORK), CHAINS, "gone"), null);
  // An ended talk.
  assert.equal(chainFor(talkOf(NETWORK, false), CHAINS, "inside-the-network"), null);
  // An edited agenda: reordered, one removed, one added.
  const t = talkOf(NETWORK);
  assert.equal(chainFor({ ...t, items: [t.items[1]!, t.items[0]!, t.items[2]!] }, CHAINS, "inside-the-network"), null);
  assert.equal(chainFor({ ...t, items: t.items.slice(0, 2) }, CHAINS, "inside-the-network"), null);
  assert.equal(chainFor({ ...t, items: [...t.items, { id: "md5-unsalted", modes: ["vulnerable"] }] }, CHAINS, "inside-the-network"), null);
});

test("chapterAt: the chapter of a lesson in the honoured chain, else null", () => {
  assert.deepEqual(chapterAt(talkOf(NETWORK), CHAINS, "inside-the-network", "ssrf-link-preview"), { chain: NETWORK, n: 2, total: 3 });
  assert.deepEqual(chapterAt(talkOf(NETWORK), CHAINS, "inside-the-network", "ssrf-port-scan"), { chain: NETWORK, n: 1, total: 3 });
  assert.equal(chapterAt(talkOf(NETWORK), CHAINS, "inside-the-network", "md5-unsalted"), null);
  assert.equal(chapterAt(talkOf(NETWORK), CHAINS, "reused-password", "ssrf-link-preview"), null);
});

test("chainAgenda: the chain's title, each lesson once in Vulnerable, active; null when a lesson is missing or has no Vulnerable", () => {
  assert.deepEqual(chainAgenda(NETWORK, INDEX), talkOf(NETWORK));
  assert.equal(chainAgenda({ ...NETWORK, lessons: [...NETWORK.lessons, "gone"] }, INDEX), null);
  assert.equal(chainAgenda({ ...NETWORK, lessons: [...NETWORK.lessons, "fixed-only"] }, INDEX), null);
  assert.equal(chainAgenda({ ...NETWORK, title: "x".repeat(90) }, INDEX)?.name, "x".repeat(80));
});

test("replacesTalk: only a non-empty agenda with other lessons, modes or a name of its own asks first", () => {
  const next = talkOf(NETWORK);
  assert.equal(replacesTalk({ name: "", items: [], active: false }, next), false);
  assert.equal(replacesTalk({ name: "Old name", items: [], active: false }, next), false);
  assert.equal(replacesTalk({ ...next, active: false }, next), false);
  // A same-lessons agenda the viewer renamed asks first, so its name is never lost without asking (amends T2-C2).
  assert.equal(replacesTalk({ ...next, name: "Renamed" }, next), true);
  assert.equal(replacesTalk({ ...next, name: "" }, next), false);
  assert.equal(replacesTalk(talkOf(LEAKED), next), true);
  assert.equal(replacesTalk({ ...next, items: next.items.slice(0, 2) }, next), true);
  assert.equal(replacesTalk({ ...next, items: next.items.map((it, i) => (i === 0 ? { ...it, modes: ["vulnerable", "fixed"] } : it)) }, next), true);
});

test("chainResets over the real chains and lessons: each chain's targets, by their first lesson", async () => {
  const catalog = await loadCatalog(CONTENT, VARS);
  const chains = await loadChains(join(CONTENT, CHAINS_DIR), catalog);
  const index = new Map<string, IndexEntry>();
  for (const e of catalog) {
    for (const v of e.variants) {
      index.set(v.meta.id, entry(v.meta.id, v.meta.target, { resetBefore: v.meta.resetBefore === true }));
    }
  }
  const resets = Object.fromEntries(chains.map((c) => [c.id, chainResets({ id: c.id, title: c.title, lessons: c.chapters.map((ch) => ch.lessonId) }, index)]));
  assert.deepEqual(resets, {
    // The shop by its first lesson; the portal by idor-invoice-id (fail-open-authorization and support-agent-refund
    // reset it again later, as reset-before lessons do in any talk).
    "reused-password": ["sqli-union-enumeration", "idor-invoice-id"],
    // Every chapter is on the intranet, and password-spraying is not reset-before.
    "insider-to-hr": ["password-spraying"],
    // The portal by ssrf-port-scan; ssrf-gopher-redis resets it itself at chapter 3.
    "inside-the-network": ["ssrf-port-scan"],
  });
});

// Synthetic: the INDEX above sets reset-before and targets that differ from the real lessons, to reach each rule.
test("chainResets: each target once, by its first lesson in chapter order; none for a target whose first lesson resets anyway", () => {
  // The portal's first lesson is ssrf-port-scan (no reset-before): reset once by it. ssrf-gopher-redis resets itself later.
  assert.deepEqual(chainResets(NETWORK, INDEX), ["ssrf-port-scan"]);
  // The shop by sqli-union-enumeration; the portal's first lesson, fail-open-authorization, is reset-before.
  assert.deepEqual(chainResets(LEAKED, INDEX), ["sqli-union-enumeration"]);
  // The intranet's first lesson resets itself; the portal by rag-hr-leak.
  assert.deepEqual(chainResets({ id: "insider-to-hr", title: "t", lessons: ["password-spraying", "rag-hr-leak"] }, INDEX), ["rag-hr-leak"]);
  // A lesson missing from the index is skipped (chainAgenda refuses the chain anyway).
  assert.deepEqual(chainResets({ id: "x-chain", title: "t", lessons: ["gone", "md5-unsalted"] }, INDEX), ["md5-unsalted"]);
});

test("chainEntries reads the index rows: chapters 1..N in order, valid ids, no repeats; anything else drops the chain", () => {
  const rows = [
    { id: "inside-the-network", title: "From one webhook form to the cache", chapters: [{ n: "1", lesson: "ssrf-port-scan" }, { n: "2", lesson: "ssrf-link-preview" }, { n: "3", lesson: "ssrf-gopher-redis" }] },
    { id: "bad-order", title: "t", chapters: [{ n: "2", lesson: "a-b" }, { n: "1", lesson: "c-d" }] },
    { id: "Bad Id", title: "t", chapters: [{ n: "1", lesson: "a-b" }] },
    { id: "bad-lesson", title: "t", chapters: [{ n: "1", lesson: "<b>" }] },
    { id: "repeat-lesson", title: "t", chapters: [{ n: "1", lesson: "a-b" }, { n: "2", lesson: "a-b" }] },
    { id: "no-chapters", title: "t", chapters: [] },
    { id: "too-many", title: "t", chapters: Array.from({ length: 7 }, (_, i) => ({ n: String(i + 1), lesson: `l-${i}` })) },
    { id: "inside-the-network", title: "a repeat", chapters: [{ n: "1", lesson: "a-b" }] },
    { id: undefined, title: undefined, chapters: [{ n: undefined, lesson: undefined }] },
  ];
  assert.deepEqual(chainEntries(rows), [NETWORK]);
});
