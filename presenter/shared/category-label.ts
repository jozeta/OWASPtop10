// How a category id is shown to people. The 2021 lab's ids are bare (`A01`); the other labs' carry their year
// (`A01-2025`, `API1-2023`, `LLM01-2025`: the folder and URL form) and read `A01:2025`, `API1:2023`, `LLM01:2025`,
// as OWASP writes them. The CI/CD lab's ids (`CICD-SEC-4`) are already OWASP's own form, so they are shown as they are.

const DATED = /^(A\d{2}|API\d{1,2}|LLM\d{2})-(\d{4})$/;

/** The CI/CD lab's ids: OWASP writes them with no year, so the id is the label and the code. */
const CICD = /^CICD-SEC-(?:[1-9]|10)$/;

/** Every lab's category id: a bare 2021 id (`A01`), a dated one (`A01-2025`, `API10-2023`, `LLM01-2025`) or a CI/CD one (`CICD-SEC-4`). */
export const CATEGORY_ID = /^(?:A\d{2}|(?:A\d{2}|API\d{1,2}|LLM\d{2})-\d{4}|CICD-SEC-(?:[1-9]|10))$/;

/** `"A01-2025"` → `"A01:2025"`, `"API1-2023"` → `"API1:2023"`, `"LLM01-2025"` → `"LLM01:2025"`; a bare id (`"A01"`) or a CI/CD id (`"CICD-SEC-4"`) is shown as it is. */
export function categoryLabel(id: string): string {
  const m = DATED.exec(id);
  return m ? `${m[1]}:${m[2]}` : id;
}

/** The category's full OWASP code in its lab's year: `("A10", "2021")` → `"A10:2021"`, `("A01-2025", "2025")` → `"A01:2025"`, `("CICD-SEC-4", "2022")` → `"CICD-SEC-4"`. */
export function categoryCode(id: string, year: string): string {
  if (CICD.test(id)) return id;
  return DATED.test(id) ? categoryLabel(id) : `${id}:${year}`;
}

/**
 * Where a lesson sits, for the talk's rows and the presenter window: its home category's label and name, then the
 * label of every other lab's category that lists it (`"A10 Server-Side Request Forgery · A01:2025 · API7:2023"`).
 */
export function placeLabel(p: { category: string; categoryName: string; places?: readonly string[] }): string {
  const home = `${categoryLabel(p.category)} ${p.categoryName}`;
  const others = (p.places ?? []).filter((id) => id !== "" && id !== p.category).map(categoryLabel);
  return [home, ...others].join(" · ");
}
