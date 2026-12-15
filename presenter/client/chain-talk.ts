// The chapter a lesson is in the viewer's talk (Task 3): the stored agenda, the chain marker and the page's hidden
// lesson and chain indexes, through chain-model.ts's chapterAt, so a stale marker, an edited agenda or a lesson
// opened outside the talk is no chapter (Review Focus 1 and 2). Read afresh at every call: another tab may have
// changed the agenda. Used by the stage, the agenda bar and the presenter window.
import { readAgenda } from "./agenda-model.ts";
import { chapterAt, readChain } from "./chain-model.ts";
import type { ChainEntry } from "./chain-model.ts";
import { readChainIndex } from "./chain-index.ts";
import { readLessonIndex } from "./lesson-index.ts";
import { viewerStorage } from "./shortcut-setting.ts";

export interface TalkChapter {
  chain: ChainEntry;
  /** 1-based. */
  n: number;
  total: number;
}

export function talkChapter(lessonId: string): TalkChapter | null {
  const storage = viewerStorage();
  const { agenda } = readAgenda(storage, readLessonIndex(document));
  return chapterAt(agenda, readChainIndex(document), readChain(storage), lessonId);
}
