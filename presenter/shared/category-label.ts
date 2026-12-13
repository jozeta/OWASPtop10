// How a category id is shown to people. The 2021 lab's ids are bare (`A01`); the 2025 lab's carry their year
// (`A01-2025`, the folder and URL form) and read `A01:2025`, as OWASP writes them.

const DATED = /^(A\d{2})-(\d{4})$/;

/** `"A01-2025"` → `"A01:2025"`; a bare id (`"A01"`) is shown as it is. */
export function categoryLabel(id: string): string {
  const m = DATED.exec(id);
  return m ? `${m[1]}:${m[2]}` : id;
}

/** The category's full OWASP code in its lab's year: `("A10", "2021")` → `"A10:2021"`, `("A01-2025", "2025")` → `"A01:2025"`. */
export function categoryCode(id: string, year: string): string {
  return DATED.test(id) ? categoryLabel(id) : `${id}:${year}`;
}

/**
 * Where a lesson sits, for the talk's rows and the presenter window: its home category's label and name, then the
 * 2025 lab's label when the lesson is listed there under another category (`"A10 Server-Side Request Forgery · A01:2025"`).
 */
export function placeLabel(p: { category: string; categoryName: string; category2025?: string }): string {
  const home = `${categoryLabel(p.category)} ${p.categoryName}`;
  return p.category2025 && p.category2025 !== p.category ? `${home} · ${categoryLabel(p.category2025)}` : home;
}
