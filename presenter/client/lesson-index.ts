// Reads the hidden lesson index the server renders (`<ol hidden data-lesson-index>`, one `<li data-…>` per
// lesson, values from the trusted catalog), so the agenda needs no API. Anything malformed is skipped.
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import type { IndexEntry, LessonIndex } from "./agenda-model.ts";
import { CATEGORY_ID } from "../shared/category-label.ts";

const ID = /^[a-z0-9-]{1,64}$/;
const PLACES_MAX = 8;

/** The other labs' category ids, space-separated: malformed ids and repeats dropped, at most PLACES_MAX. */
function readPlaces(text: string | undefined): string[] {
  const places: string[] = [];
  for (const p of (text ?? "").split(" ")) {
    if (places.length === PLACES_MAX) break;
    if (CATEGORY_ID.test(p) && !places.includes(p)) places.push(p);
  }
  return places;
}

function readModes(text: string | undefined): Mode[] | null {
  const parts = (text ?? "").split(",");
  const modes: Mode[] = [];
  for (const p of parts) {
    if (!(MODES as readonly string[]).includes(p)) return null;
    if (!modes.includes(p as Mode)) modes.push(p as Mode);
  }
  return modes.length > 0 ? modes : null;
}

export function readLessonIndex(root: ParentNode): LessonIndex {
  const index = new Map<string, IndexEntry>();
  for (const li of root.querySelectorAll<HTMLElement>("[data-lesson-index] > li")) {
    const d = li.dataset;
    const id = d["id"] ?? "";
    const modes = readModes(d["modes"]);
    if (!ID.test(id) || modes === null || index.has(id)) continue;
    index.set(id, {
      id,
      title: d["title"] ?? id,
      category: d["category"] ?? "",
      categoryName: d["categoryName"] ?? "",
      places: readPlaces(d["places"]),
      target: d["target"] ?? "",
      targetLabel: d["targetLabel"] ?? "",
      modes: MODES.filter((m) => modes.includes(m)),
      stage: d["stage"] === "true",
      resetBefore: d["resetBefore"] === "true",
    });
  }
  return index;
}
