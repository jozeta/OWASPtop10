// The forge's release store (ruling P-F5, lab plumbing): each repository's current production release, the files of the
// deployed commit's `site/` (Task 3 publishes them), at most RELEASE_MAX bytes in all. In memory per repository
// (`<lesson>/<mode>`), so a restart (Reset) empties it. The intranet's Service status page reads it through the API.

export const RELEASE_MAX = 64 * 1024;

export interface Release {
  sha: string;
  ref: string;
  actor: string;
  deployed: string;
  /** Path under site/ → its text. */
  files: Record<string, string>;
}

const stamp = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export class ReleaseStore {
  readonly #current = new Map<string, Release>();
  readonly #now: () => Date;

  constructor(now: () => Date = () => new Date()) {
    this.#now = now;
  }

  /** Makes `r` the repository's release; throws, changing nothing, when its files pass RELEASE_MAX. */
  set(key: string, r: Omit<Release, "deployed">): Release {
    const size = Object.entries(r.files).reduce((n, [path, text]) => n + Buffer.byteLength(path) + Buffer.byteLength(text), 0);
    if (size > RELEASE_MAX) throw new Error(`a release is at most ${RELEASE_MAX / 1024} KiB`);
    const release = { ...r, files: { ...r.files }, deployed: stamp(this.#now()) };
    this.#current.set(key, release);
    return { ...release, files: { ...release.files } };
  }

  get(key: string): Release | null {
    const r = this.#current.get(key);
    return r ? { ...r, files: { ...r.files } } : null;
  }

  clear(): void {
    this.#current.clear();
  }
}
