import type { TraceEvent } from "../../../packages/trace/src/types.ts";

const MAX_PER_VARIANT = 200;

export class TraceStore {
  #events = new Map<string, TraceEvent[]>();
  #subscribers = new Map<string, Set<(e: TraceEvent) => void>>();

  add(e: TraceEvent): void {
    let list = this.#events.get(e.variant);
    if (!list) this.#events.set(e.variant, (list = []));
    list.push(e);
    if (list.length > MAX_PER_VARIANT) list.splice(0, list.length - MAX_PER_VARIANT);
    for (const fn of this.#subscribers.get(e.variant) ?? []) {
      try {
        fn(e);
      } catch {
        // one broken subscriber (e.g. a closed connection) must not stop the others
      }
    }
  }

  /** Forgets a variant's history (after its target was reset). Live subscribers stay subscribed. */
  clear(variant: string): void {
    this.#events.delete(variant);
  }

  recent(variant: string): TraceEvent[] {
    return [...(this.#events.get(variant) ?? [])];
  }

  subscribe(variant: string, fn: (e: TraceEvent) => void): () => void {
    let set = this.#subscribers.get(variant);
    if (!set) this.#subscribers.set(variant, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }
}
