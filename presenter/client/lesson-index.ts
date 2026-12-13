// Reads the hidden lesson index the server renders (`<ol hidden data-lesson-index>`, one `<li data-…>` per
// lesson, values from the trusted catalog), so the agenda needs no API. Anything malformed is skipped.
import { MODES } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import type { IndexEntry, LessonIndex } from "./agenda-model.ts";

const ID = /^[a-z0-9-]{1,64}$/;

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
    // dataset camel-cases only a dash before a letter: data-category-2025 is "category-2025", its -name "category-2025Name".
    const category2025 = d["category-2025"];
    index.set(id, {
      id,
      title: d["title"] ?? id,
      category: d["category"] ?? "",
      categoryName: d["categoryName"] ?? "",
      ...(category2025 ? { category2025, category2025Name: d["category-2025Name"] ?? "" } : {}),
      target: d["target"] ?? "",
      targetLabel: d["targetLabel"] ?? "",
      modes: MODES.filter((m) => modes.includes(m)),
      stage: d["stage"] === "true",
      resetBefore: d["resetBefore"] === "true",
    });
  }
  return index;
}
