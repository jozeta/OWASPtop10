// The talk's clock (R14): when the talk started (Start talk) and when the current lesson started (the first load of
// a lesson page whose id differs from the last), in this browser's localStorage so the presenter window can be closed
// and opened again. A convenience that may be lost: every access is guarded, anything invalid reads as null, and the
// writers return the clock they computed even when storage throws. Pure, so it is unit-tested in Node.

export const CLOCK_KEY = "owasptop10.talk-clock";

export interface TalkClock {
  /** Epoch ms of Start talk, or null before one. */
  talk: number | null;
  /** Epoch ms the current lesson's page first opened, or null. */
  lesson: number | null;
  lessonId: string | null;
}

const ID = /^[a-z0-9-]{1,64}$/;
/** A stored clock is three short fields: anything longer is not one. */
const STORED_MAX = 512;

const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

export function readClock(storage: Storage | null): TalkClock {
  let text: string | null = null;
  try {
    text = storage?.getItem(CLOCK_KEY) ?? null;
  } catch {
    text = null;
  }
  if (text === null || text.length > STORED_MAX) return { talk: null, lesson: null, lessonId: null };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { talk: null, lesson: null, lessonId: null };
  const o = data as Record<string, unknown>;
  const id = o["lessonId"];
  return { talk: time(o["talk"]), lesson: time(o["lesson"]), lessonId: typeof id === "string" && ID.test(id) ? id : null };
}

function write(storage: Storage | null, clock: TalkClock): TalkClock {
  try {
    storage?.setItem(CLOCK_KEY, JSON.stringify(clock));
  } catch {
    // storage blocked or full: the clock just isn't remembered
  }
  return clock;
}

/** Start talk: the talk and the current lesson start now. */
export function startTalkClock(storage: Storage | null, now: number): TalkClock {
  return write(storage, { ...readClock(storage), talk: now, lesson: now });
}

/** A lesson page opened: the same lesson keeps its start, another one starts now. */
export function noteLesson(storage: Storage | null, id: string, now: number): TalkClock {
  const c = readClock(storage);
  if (c.lessonId === id && c.lesson !== null) return c;
  return write(storage, { ...c, lesson: now, lessonId: ID.test(id) ? id : null });
}

/** The window's "Restart the clock": both start now. */
export function restartClock(storage: Storage | null, now: number, id: string | null): TalkClock {
  const c = readClock(storage);
  return write(storage, { talk: now, lesson: now, lessonId: id !== null && ID.test(id) ? id : c.lessonId });
}

/** A duration as m:ss, or h:mm:ss from an hour on; anything that isn't a duration is 0:00. */
export function elapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0:00";
  const all = Math.floor(ms / 1000);
  const h = Math.floor(all / 3600);
  const m = Math.floor((all % 3600) / 60);
  const s = String(all % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
