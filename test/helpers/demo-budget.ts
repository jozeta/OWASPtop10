import { demoStep, parseVariant } from "../../presenter/src/content/parse.ts";
import { VARS } from "../helpers/presenter.ts";

/** R1: a lesson's Demo may have at most this many distinct fences and this many in all. */
export const MAX_DISTINCT = 10;
export const MAX_TOTAL = 18;

/**
 * R1's counting. `total` is every fence in the Demo step (any kind); `distinct` counts the fence
 * texts after each whole word `vulnerable|naive|fixed` becomes `MODE`, so the same sign-in written
 * for three modes counts once. Reads the lesson with the content parser, so a malformed lesson throws.
 */
export function demoBudget(markdown: string, file: string): { total: number; distinct: number } {
  const commands = demoStep(parseVariant(markdown, file, VARS)).commands;
  const texts = commands.map((c) => c.text.replace(/\b(?:vulnerable|naive|fixed)\b/g, "MODE"));
  return { total: commands.length, distinct: new Set(texts).size };
}
