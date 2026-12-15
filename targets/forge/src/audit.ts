// The forge's audit store (ruling P-F7, lab plumbing): Nordvik Ops · Logs' own store (packages/ops-log), one scope
// per lesson and mode, every line from the source `forge`. The store formats, escapes and bounds every line (500 lines
// and 50 alerts a scope, 2048 bytes a line); a mode's `audit` decides only what is written. In memory: a restart
// (Reset) empties it. The intranet's Audit log page reads it through the build face's API.
import { LINE_MAX, MAX_ALERTS, MAX_LINES, OpsLog } from "../../../packages/ops-log/src/store.ts";
import type { OpsView } from "../../../packages/ops-log/src/store.ts";
import { MODES } from "./variants/mode.ts";
import type { AuditLog } from "./variants/mode.ts";

export { LINE_MAX, MAX_ALERTS, MAX_LINES };

export class AuditStore {
  readonly #log: OpsLog;

  /** A scope `<lesson>/<mode>` for each lesson and mode; any other is refused. */
  constructor(lessons: readonly string[], now?: () => Date) {
    this.#log = new OpsLog(
      lessons.flatMap((l) => MODES.map((m) => `${l}/${m}`)),
      now ? { now } : {},
    );
  }

  log(lesson: string, mode: string): AuditLog {
    return this.#log.logger(`${lesson}/${mode}`, "forge");
  }

  all(lesson: string, mode: string): OpsView {
    return this.#log.all(`${lesson}/${mode}`);
  }

  clear(): void {
    this.#log.clear();
  }
}
