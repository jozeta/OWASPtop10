// The app is The Broken Lab; each lab in it is a set of categories with lessons. The home page
// renders one section per lab, in this order. A new lab is one more entry here (and its categories
// and content); existing URLs (/c/<category>, /v/<variant>) don't change.
import { CATEGORIES } from "./categories.ts";
import type { CategoryId } from "./categories.ts";

export const APP_NAME = "The Broken Lab";

export interface Lab {
  /** Stable id, used for the section's anchor (#lab-<id>). */
  id: string;
  title: string;
  edition: string;
  /** One sentence under the lab's heading. */
  summary: string;
  /** Its categories, in the order the home page shows them. */
  categories: readonly CategoryId[];
}

export const LABS: readonly Lab[] = [
  {
    id: "owasp-top10-2021",
    title: "OWASP Top 10 lab",
    edition: "2021 edition",
    summary: "The ten categories of the OWASP Top 10 (2021), each with lessons that attack Nordvik's shop, customer portal and intranet.",
    categories: CATEGORIES.map((c) => c.id),
  },
];
