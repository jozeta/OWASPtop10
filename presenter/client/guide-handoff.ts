// The G handoff: a page that leaves for a lesson's Demo (G on another step, or a talk's move from the stage) sets a
// per-tab mark just before it navigates; the Demo page opens the stage once if the mark is fresh. Per tab and
// same-origin only (sessionStorage), read once, so no URL and no other page can open the stage.

export const GUIDE_HANDOFF = "owasptop10.guide-open";
export const HANDOFF_MS = 10_000;

/** Marks this tab's next Demo page to open the stage. Without storage the Demo just opens without it. */
export function handOffStage(): void {
  try {
    sessionStorage.setItem(GUIDE_HANDOFF, String(Date.now()));
  } catch {
    // storage blocked: the Demo opens without the stage
  }
}

/** True once when the mark was set in the last HANDOFF_MS; the mark is removed either way. */
export function takeHandOff(): boolean {
  let at: string | null = null;
  try {
    at = sessionStorage.getItem(GUIDE_HANDOFF);
    sessionStorage.removeItem(GUIDE_HANDOFF);
  } catch {
    return false;
  }
  if (at === null || !/^\d+$/.test(at)) return false;
  const age = Date.now() - Number(at);
  return age >= 0 && age < HANDOFF_MS;
}
