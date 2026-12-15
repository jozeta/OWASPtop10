// CI/CD lab, the forge's stores (Task 2, S-7, P-F7): a push of a branch other than main opens its pull request or
// updates the open one; the audit store is Nordvik Ops · Logs' (500 lines, 50 alerts, 2048 bytes a line, control
// characters escaped) with one scope per lesson and mode; pipelines and releases are bounded per repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PULLS, PullStore } from "../../targets/forge/src/pulls.ts";
import { AuditStore, LINE_MAX, MAX_ALERTS, MAX_LINES } from "../../targets/forge/src/audit.ts";
import { MAX_PIPELINES, PIPELINE_LOG_MAX, PipelineStore } from "../../targets/forge/src/pipelines.ts";
import { RELEASE_MAX, ReleaseStore } from "../../targets/forge/src/releases.ts";
import { ZERO_SHA } from "../../targets/forge/src/variants/mode.ts";
import type { RefUpdate } from "../../targets/forge/src/variants/mode.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const T = () => new Date("2026-12-15T10:00:00Z");
const upd = (ref: string, old: string, next: string): RefUpdate => ({
  ref,
  old,
  new: next,
  kind: old === ZERO_SHA ? "create" : next === ZERO_SHA ? "delete" : "update",
  fastForward: false,
});

test("a branch push opens a pull request; the next push of it updates the same one; main and tags open none", () => {
  const pulls = new PullStore(T);
  const k = "forge-selftest/vulnerable";
  const opened = pulls.onUpdate(k, upd("refs/heads/fix-typo", ZERO_SHA, A), "ext.mikael", "Fix a typo");
  assert.deepEqual(opened, { id: 1, branch: "fix-typo", head: A, title: "Fix a typo", author: "ext.mikael", state: "open", approved: false, opened: "2026-12-15T10:00:00Z", updated: "2026-12-15T10:00:00Z" });
  const again = pulls.onUpdate(k, upd("refs/heads/fix-typo", A, B), "ext.mikael", "Fix two typos");
  assert.equal(again?.id, 1);
  assert.equal(again?.head, B);
  assert.equal(again?.title, "Fix two typos");
  assert.equal(pulls.onUpdate(k, upd("refs/heads/main", A, B), "henrik.dahl", "x"), null);
  assert.equal(pulls.onUpdate(k, upd("refs/tags/release-1", ZERO_SHA, A), "henrik.dahl", "x"), null);
  assert.equal(pulls.list(k).length, 1);
  // Deleting the branch closes it; pushing it again opens a new one.
  assert.equal(pulls.onUpdate(k, upd("refs/heads/fix-typo", B, ZERO_SHA), "ext.mikael", "")?.state, "closed");
  assert.equal(pulls.onUpdate(k, upd("refs/heads/fix-typo", ZERO_SHA, A), "ext.mikael", "Again")?.id, 2);
  // Per repository: another mode has its own numbering.
  assert.equal(pulls.onUpdate("forge-selftest/fixed", upd("refs/heads/x", ZERO_SHA, A), "a", "t")?.id, 1);
  // Copies: changing a listed one changes nothing.
  pulls.list(k)[0]!.title = "changed";
  assert.notEqual(pulls.list(k)[0]!.title, "changed");
  pulls.clear();
  assert.deepEqual(pulls.list(k), []);
});

test("seeded pull requests (the approved history) list first, and the store keeps at most MAX_PULLS, newest kept", () => {
  const pulls = new PullStore(T);
  const k = "lesson/naive";
  pulls.seed(k, [{ branch: "update-banner", head: A, title: "Update the banner", author: "henrik.dahl", state: "merged", approved: true, opened: "2026-11-02T09:00:00Z", updated: "2026-11-02T10:00:00Z" }]);
  assert.equal(pulls.list(k)[0]?.id, 1);
  assert.equal(pulls.list(k)[0]?.approved, true);
  assert.equal(pulls.onUpdate(k, upd("refs/heads/x", ZERO_SHA, B), "a", "t")?.id, 2);
  for (let i = 0; i < MAX_PULLS + 5; i++) pulls.onUpdate(k, upd(`refs/heads/b${i}`, ZERO_SHA, A), "a", `t${i}`);
  const list = pulls.list(k);
  assert.equal(list.length, MAX_PULLS);
  assert.equal(list.at(-1)?.title, `t${MAX_PULLS + 4}`);
  // A title is one line, cut to 200 characters.
  const long = pulls.onUpdate(k, upd("refs/heads/long", ZERO_SHA, A), "a", `${"x".repeat(300)}\nsecond`);
  assert.equal(long?.title.length, 200);
  assert.ok(!long?.title.includes("\n"));
});

test("the audit store: one scope per lesson and mode, source forge, Nordvik Ops · Logs' bounds and escaping", () => {
  assert.deepEqual([MAX_LINES, MAX_ALERTS, LINE_MAX], [500, 50, 2048]);
  const audit = new AuditStore(["forge-selftest"], T);
  const log = audit.log("forge-selftest", "fixed");
  log.info("push", "update refs/heads/main by selftest");
  log.alert("History of main was rewritten", "main a..b by x\nforged");
  const all = audit.all("forge-selftest", "fixed");
  assert.deepEqual(all.lines, ["2026-12-15T10:00:00Z INFO forge: push: update refs/heads/main by selftest"]);
  assert.equal(all.alerts[0]?.title, "History of main was rewritten");
  assert.equal(all.alerts[0]?.detail, "main a..b by x\\nforged", "a newline is written as text");
  assert.deepEqual(audit.all("forge-selftest", "vulnerable"), { lines: [], alerts: [] }, "modes are apart");
  assert.throws(() => audit.log("other-lesson", "fixed"), /unknown scope/);
  for (let i = 0; i < MAX_LINES + 10; i++) log.warn("push", `line ${i} ${"y".repeat(3000)}`);
  for (let i = 0; i < MAX_ALERTS + 10; i++) log.alert(`a${i}`, "d");
  const full = audit.all("forge-selftest", "fixed");
  assert.equal(full.lines.length, MAX_LINES);
  assert.equal(full.alerts.length, MAX_ALERTS);
  assert.ok(full.lines.every((l) => Buffer.byteLength(l) <= LINE_MAX));
  audit.clear();
  assert.deepEqual(audit.all("forge-selftest", "fixed"), { lines: [], alerts: [] });
});

test("pipelines: numbered per repository, at most 50 kept, a log at most 256 KiB; get answers one with its log", () => {
  assert.deepEqual([MAX_PIPELINES, PIPELINE_LOG_MAX], [50, 256 * 1024]);
  const store = new PipelineStore(T);
  const k = "forge-selftest/vulnerable";
  const p = store.start(k, { ref: "refs/heads/fix", sha: A, event: "pull_request", actor: "selftest" });
  assert.equal(p.id, 1);
  assert.equal(p.status, "running");
  store.finish(k, p.id, "succeeded", `${"z".repeat(PIPELINE_LOG_MAX + 100)}`);
  const got = store.get(k, 1);
  assert.equal(got?.status, "succeeded");
  assert.ok(Buffer.byteLength(got!.log) <= PIPELINE_LOG_MAX + 100 && got!.log.endsWith("the rest is not kept.]\n"), "cut, with a note");
  assert.equal(store.list(k)[0]!.id, 1);
  assert.equal("log" in store.list(k)[0]!, false, "the list carries no logs");
  for (let i = 0; i < MAX_PIPELINES + 3; i++) store.start(k, { ref: "refs/heads/main", sha: B, event: "push", actor: "a" });
  assert.equal(store.list(k).length, MAX_PIPELINES);
  assert.equal(store.get(k, 1), undefined, "the oldest is dropped");
  assert.equal(store.list(k).at(-1)?.id, MAX_PIPELINES + 4);
  store.clear();
  assert.deepEqual(store.list(k), []);
});

test("releases: the current one per repository, its files at most 64 KiB in all", () => {
  assert.equal(RELEASE_MAX, 64 * 1024);
  const store = new ReleaseStore(T);
  const k = "forge-selftest/naive";
  assert.equal(store.get(k), null);
  store.set(k, { sha: A, ref: "refs/heads/main", actor: "selftest", files: { "index.html": "<h1>Status</h1>" } });
  assert.deepEqual(store.get(k), { sha: A, ref: "refs/heads/main", actor: "selftest", deployed: "2026-12-15T10:00:00Z", files: { "index.html": "<h1>Status</h1>" } });
  assert.throws(() => store.set(k, { sha: B, ref: "refs/heads/main", actor: "x", files: { "a.html": "x".repeat(RELEASE_MAX + 1) } }), /64 KiB/);
  assert.equal(store.get(k)?.sha, A, "a refused release changes nothing");
  store.clear();
  assert.equal(store.get(k), null);
});
