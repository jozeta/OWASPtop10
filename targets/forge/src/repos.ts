// The forge's repositories (lab plumbing): one bare repository per lesson and mode, copied from the read-only seed at
// every start (and by the loopback reset), read with plain git, and bounded: a push may only name branches and tags,
// a repository keeps at most 20 refs, an archive is a commit's tree of at most 512 KiB with no symlink or submodule.
import { chmodSync, cpSync, readdirSync, rmSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { SHA, git } from "./git.ts";
import type { RefCommand, RefUpdate, RepoView } from "./variants/mode.ts";

/** A repository keeps at most this many refs (branches and tags). */
export const MAX_REFS = 20;
/** An archive (`git archive --format=tar`) is at most this many bytes. */
export const ARCHIVE_MAX = 512 * 1024;

export const repoName = (lesson: string, mode: string): string => `${lesson}-${mode}.git`;

/** Makes every directory 0700 and every file 0600 under `dir` (the seed is read-only; git must write the copy). */
function ownWritable(dir: string): void {
  chmodSync(dir, 0o700);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) ownWritable(path);
    else if (entry.isFile()) chmodSync(path, 0o600);
  }
}

/** Replaces each named repository under `root` with a fresh, writable copy of the seed's. */
export function copySeeds(seedRoot: string, root: string, names: readonly string[]): void {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  for (const name of names) {
    const from = join(seedRoot, name);
    if (!statSync(from).isDirectory()) throw new Error(`forge: no seed repository ${name}`);
    const to = join(root, name);
    rmSync(to, { recursive: true, force: true });
    cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    ownWritable(to);
  }
}

export interface RefInfo {
  name: string;
  sha: string;
  subject: string;
  author: string;
  /** The commit's (or tag's) date, ISO 8601 in UTC. */
  date: string;
}

export type Archive = { kind: "ok"; tar: Buffer } | { kind: "missing" } | { kind: "symlink" } | { kind: "too-large" };

const iso = (s: string): string => {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().replace(/\.\d{3}Z$/, "Z");
};

export class Repo implements RepoView {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }

  async refs(): Promise<Record<string, string>> {
    const r = await git(this.dir, ["for-each-ref", "--format=%(refname) %(objectname)"]);
    if (r.code !== 0) throw new Error(`forge: cannot read the refs of ${this.dir}: ${r.stderr}`);
    const refs: Record<string, string> = {};
    for (const line of r.stdout.toString("utf8").split("\n")) {
      const m = /^(\S+) ([0-9a-f]{40})$/.exec(line);
      if (m) refs[m[1]!] = m[2]!;
    }
    return refs;
  }

  /** Every ref with its commit's subject, author and date (a tag's own, for an annotated tag). */
  async refList(): Promise<RefInfo[]> {
    const r = await git(this.dir, ["for-each-ref", "--format=%(refname)%00%(objectname)%00%(subject)%00%(authorname)%(taggername)%00%(creatordate:iso-strict)"]);
    if (r.code !== 0) throw new Error(`forge: cannot read the refs of ${this.dir}: ${r.stderr}`);
    return r.stdout
      .toString("utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name = "", sha = "", subject = "", author = "", date = ""] = line.split("\0");
        return { name, sha, subject: subject.slice(0, 200), author: author.slice(0, 100), date: iso(date) };
      });
  }

  async isAncestor(a: string, b: string): Promise<boolean> {
    if (!SHA.test(a) || !SHA.test(b)) return false;
    return (await git(this.dir, ["merge-base", "--is-ancestor", a, b])).code === 0;
  }

  /** A commit's subject line, "" when there is none. */
  async subject(sha: string): Promise<string> {
    if (!SHA.test(sha)) return "";
    const r = await git(this.dir, ["log", "-1", "--format=%s", sha, "--"]);
    return r.code === 0 ? r.stdout.toString("utf8").trim().slice(0, 200) : "";
  }

  async isCommit(sha: string): Promise<boolean> {
    if (!SHA.test(sha)) return false;
    const r = await git(this.dir, ["cat-file", "-t", sha]);
    return r.code === 0 && r.stdout.toString("ascii").trim() === "commit";
  }

  /** The commit's tree as a tar: refused when the commit is unknown, holds a symlink or a submodule, or is too large. */
  async archive(sha: string): Promise<Archive> {
    if (!(await this.isCommit(sha))) return { kind: "missing" };
    const tree = await git(this.dir, ["ls-tree", "-r", "-z", "--full-tree", sha]);
    if (tree.code !== 0) return { kind: "missing" };
    for (const entry of tree.stdout.toString("utf8").split("\0")) {
      if (/^(120000|160000) /.test(entry)) return { kind: "symlink" };
    }
    const tar = await git(this.dir, ["archive", "--format=tar", sha], { maxOutput: ARCHIVE_MAX });
    if (tar.overflow) return { kind: "too-large" };
    if (tar.code !== 0) return { kind: "missing" };
    return { kind: "ok", tar: tar.stdout };
  }
}

/** A branch or a tag with a name git and a person can both read: no `..`, `//`, `.lock`, leading `-` or `.`, spaces or controls. */
const REF_NAME = /^refs\/(heads|tags)\/(?![-./])(?!.*\.\.)(?!.*\/\/)(?!.*\.lock(\/|$))(?!.*\/[-.])[A-Za-z0-9._\-/]{1,100}(?<![/.])$/;

/**
 * The plumbing's own refusals for a push, by ref: a ref that is not a branch or a tag, or a repository that would hold
 * more than MAX_REFS refs after it. Empty when the push is within bounds (the mode decides the rest).
 */
export function checkCommands(commands: readonly RefCommand[], before: Readonly<Record<string, string>>): Map<string, string> {
  const reasons = new Map<string, string>();
  for (const c of commands) if (!REF_NAME.test(c.ref)) reasons.set(c.ref, "Nordvik Git takes branches and tags with plain names only");
  const after = new Set(Object.keys(before));
  for (const c of commands) {
    if (c.kind === "delete") after.delete(c.ref);
    else after.add(c.ref);
  }
  if (after.size > MAX_REFS) {
    for (const c of commands) if (c.kind === "create" && !reasons.has(c.ref)) reasons.set(c.ref, `a repository keeps at most ${MAX_REFS} refs`);
  }
  return reasons;
}

/** The commands git applied (their ref now has the new value, or is gone for a delete), each with whether it was a fast-forward. */
export async function appliedUpdates(repo: RepoView, commands: readonly RefCommand[], after: Readonly<Record<string, string>>): Promise<RefUpdate[]> {
  const updates: RefUpdate[] = [];
  for (const c of commands) {
    const applied = c.kind === "delete" ? !Object.hasOwn(after, c.ref) : after[c.ref] === c.new;
    if (!applied) continue;
    updates.push({ ...c, fastForward: c.kind === "update" && (await repo.isAncestor(c.old, c.new)) });
  }
  return updates;
}

/** One job at a time per key (a repository: one push processed at a time), in arrival order; other keys run beside it. */
export class Locks {
  readonly #tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, job: () => Promise<T>): Promise<T> {
    const prev = this.#tails.get(key) ?? Promise.resolve();
    const result = prev.then(job, job);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.#tails.set(key, tail);
    void tail.then(() => {
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    });
    return result;
  }
}
