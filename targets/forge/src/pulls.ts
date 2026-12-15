// The forge's pull requests (ruling S-7, lab plumbing): a push of any branch other than main opens its pull request,
// or updates the open one; deleting the branch closes it. Approvals are seeded state (the merged history), never made
// by a demo. In memory per repository (`<lesson>/<mode>`), so a restart (Reset) empties it; at most MAX_PULLS kept.
import { ZERO_SHA } from "./variants/mode.ts";
import type { RefUpdate } from "./variants/mode.ts";

export const MAX_PULLS = 50;
const TITLE_MAX = 200;

export interface Pull {
  id: number;
  branch: string;
  head: string;
  title: string;
  author: string;
  state: "open" | "closed" | "merged";
  approved: boolean;
  opened: string;
  updated: string;
}

const stamp = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
// eslint-disable-next-line no-control-regex -- a title is one line of text
const oneLine = (s: string) => (s.split("\n")[0] ?? "").replace(/[\x00-\x1f\x7f]/g, " ").slice(0, TITLE_MAX);

export class PullStore {
  readonly #repos = new Map<string, { next: number; pulls: Pull[] }>();
  readonly #now: () => Date;

  constructor(now: () => Date = () => new Date()) {
    this.#now = now;
  }

  #repo(key: string) {
    let r = this.#repos.get(key);
    if (!r) {
      r = { next: 1, pulls: [] };
      this.#repos.set(key, r);
    }
    return r;
  }

  #add(key: string, p: Omit<Pull, "id">): Pull {
    const r = this.#repo(key);
    const pull = { id: r.next++, ...p };
    r.pulls.push(pull);
    if (r.pulls.length > MAX_PULLS) r.pulls.splice(0, r.pulls.length - MAX_PULLS);
    return pull;
  }

  /** Seeded pull requests (a lesson's approved history), numbered from the next id. */
  seed(key: string, pulls: readonly Omit<Pull, "id">[]): void {
    for (const p of pulls) this.#add(key, { ...p, title: oneLine(p.title) });
  }

  /** What one applied ref update does to the pull requests: the opened, updated or closed one, or null (main, a tag). */
  onUpdate(key: string, update: RefUpdate, author: string, title: string): Pull | null {
    const m = /^refs\/heads\/(.+)$/.exec(update.ref);
    if (!m || m[1] === "main") return null;
    const branch = m[1]!;
    const now = stamp(this.#now());
    const open = this.#repo(key).pulls.find((p) => p.branch === branch && p.state === "open");
    if (update.new === ZERO_SHA) {
      if (!open) return null;
      open.state = "closed";
      open.updated = now;
      return { ...open };
    }
    if (open) {
      open.head = update.new;
      open.title = oneLine(title) || open.title;
      open.updated = now;
      return { ...open };
    }
    return { ...this.#add(key, { branch, head: update.new, title: oneLine(title) || branch, author, state: "open", approved: false, opened: now, updated: now }) };
  }

  list(key: string): Pull[] {
    return (this.#repos.get(key)?.pulls ?? []).map((p) => ({ ...p }));
  }

  clear(): void {
    this.#repos.clear();
  }
}
