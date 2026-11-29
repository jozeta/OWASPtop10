// The app is The Broken Lab; each lab in it owns its categories, and each category's lessons live in
// content/<category id>/. The home page renders one section per lab, in this order. A new lab is one
// more entry here, with its own categories and content; existing URLs (/c/<category>, /v/<variant>)
// don't change. Category ids are unique across all labs (checkLabs), and a content folder that no
// lab lists is an error when the catalog loads (content/load.ts).
import { OWASP_TOP10_2021_CATEGORIES } from "./owasp-top10-2021.ts";

export const APP_NAME = "The Broken Lab";

export interface Category {
  /** Unique across labs; also the content folder and the /c/<id> URL. */
  id: string;
  name: string;
  summary: string;
  /** Where to read more about the category (its lab's reference). */
  infoUrl: string;
  /** The icon's name in presenter/public/icons/. */
  icon: string;
}

export interface Lab {
  /** Stable id, used for the section's anchor (#lab-<id>). */
  id: string;
  title: string;
  edition: string;
  /** One sentence under the lab's heading. */
  summary: string;
  /** The text of a category's infoUrl link, e.g. "Read about it on owasp.org". */
  infoLinkLabel: string;
  /** Its categories, in the order the home page shows them. */
  categories: readonly Category[];
}

/** Throws on a lab without categories, a repeated lab id, or a category id in two labs. */
export function checkLabs(labs: readonly Lab[]): void {
  const labIds = new Set<string>();
  const owner = new Map<string, string>();
  for (const lab of labs) {
    if (labIds.has(lab.id)) throw new Error(`duplicate lab id "${lab.id}"`);
    labIds.add(lab.id);
    if (lab.categories.length === 0) throw new Error(`lab "${lab.id}" has no categories`);
    for (const c of lab.categories) {
      const other = owner.get(c.id);
      if (other !== undefined) throw new Error(`category ${c.id} is in two labs: "${other}" and "${lab.id}"`);
      owner.set(c.id, lab.id);
    }
  }
}

export const LABS: readonly Lab[] = [
  {
    id: "owasp-top10-2021",
    title: "OWASP Top 10 lab",
    edition: "2021 edition",
    summary: "The ten categories of the OWASP Top 10 (2021), each with lessons that attack Nordvik's shop, customer portal and intranet.",
    infoLinkLabel: "Read about it on owasp.org",
    categories: OWASP_TOP10_2021_CATEGORIES,
  },
];
checkLabs(LABS);

/** Every lab's categories, in lab order. */
export const ALL_CATEGORIES: readonly Category[] = LABS.flatMap((l) => l.categories);
