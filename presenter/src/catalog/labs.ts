// The app is The Broken Lab; each lab in it owns its categories, and each category's lessons live in
// content/<category id>/. The home page renders one section per lab, in this order. A new lab is one
// more entry here, with its own categories and content; existing URLs (/c/<category>, /v/<variant>)
// don't change. Category ids are unique across all labs (checkLabs), and a content folder that no
// lab lists is an error when the catalog loads (content/load.ts).
import { OWASP_TOP10_2021_CATEGORIES } from "./owasp-top10-2021.ts";
import { OWASP_TOP10_2025_CATEGORIES } from "./owasp-top10-2025.ts";
import { OWASP_API_2023_CATEGORIES } from "./owasp-api-2023.ts";
import { OWASP_LLM_2025_CATEGORIES } from "./owasp-llm-2025.ts";
import { OWASP_CICD_CATEGORIES } from "./owasp-cicd-top10.ts";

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
  /**
   * When set, the category's page lists exactly these lesson ids, in this order: lessons whose home is another
   * category are cross-listed, never copied. Its own folder's lessons must be among them (content/load.ts).
   */
  lessons?: readonly string[];
}

export interface Lab {
  /** Stable id, used for the section's anchor (#lab-<id>). */
  id: string;
  title: string;
  edition: string;
  /** The edition's year, e.g. "2021": a bare category id reads `<id>:<year>` (categoryCode). */
  year: string;
  /** One sentence under the lab's heading. */
  summary: string;
  /** The text of a category's infoUrl link, e.g. "Read about it on owasp.org". */
  infoLinkLabel: string;
  /** How a lesson page names the lab when it lists a lesson from elsewhere: "In the <listedAs>: …". */
  listedAs: string;
  /** The lab's option on the Agenda page's "Group lessons by" toggle. */
  groupingLabel: string;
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

/** The OWASP Top 10:2025 lab's id. */
export const LAB_2025 = "owasp-top10-2025";

/** The OWASP API Security Top 10 (2023) lab's id. */
export const LAB_API_2023 = "owasp-api-top10-2023";

/** The OWASP Top 10 for LLM Applications (2025) lab's id. */
export const LAB_LLM_2025 = "owasp-llm-top10-2025";

/** The OWASP Top 10 CI/CD Security Risks lab's id. */
export const LAB_CICD = "owasp-cicd-top10";

export const LABS: readonly Lab[] = [
  {
    id: "owasp-top10-2021",
    title: "OWASP Top 10 lab",
    edition: "2021 edition",
    year: "2021",
    summary: "The ten categories of the OWASP Top 10 (2021), each with lessons that attack Nordvik's shop, customer portal and intranet.",
    infoLinkLabel: "Read about it on owasp.org",
    listedAs: "2021 edition",
    groupingLabel: "2021 edition",
    categories: OWASP_TOP10_2021_CATEGORIES,
  },
  {
    id: LAB_2025,
    title: "OWASP Top 10:2025 lab",
    edition: "2025 edition",
    year: "2025",
    summary: "The ten categories of the OWASP Top 10:2025. Most lessons are the 2021 lab's, listed under their new number; A10:2025 adds new ones.",
    infoLinkLabel: "Read about it on owasp.org",
    listedAs: "2025 edition",
    groupingLabel: "2025 edition",
    categories: OWASP_TOP10_2025_CATEGORIES,
  },
  {
    id: LAB_API_2023,
    title: "OWASP API Security Top 10 lab",
    edition: "2023 edition",
    year: "2023",
    summary: "The ten categories of the OWASP API Security Top 10 (2023): the OWASP labs' attacks on Nordvik's APIs, listed under their API number, and new lessons where the API list has no web counterpart.",
    infoLinkLabel: "Read about it on owasp.org",
    listedAs: "API Security Top 10",
    groupingLabel: "API Security 2023",
    categories: OWASP_API_2023_CATEGORIES,
  },
  {
    id: LAB_LLM_2025,
    title: "OWASP Top 10 for LLM Applications lab",
    edition: "2025 edition",
    year: "2025",
    summary: "The ten categories of the OWASP Top 10 for LLM Applications (2025): attacks on Nordvik's assistants, which run on a small language model in the lab.",
    infoLinkLabel: "Read about it on genai.owasp.org",
    listedAs: "LLM Top 10",
    groupingLabel: "LLM Top 10 2025",
    categories: OWASP_LLM_2025_CATEGORIES,
  },
  {
    id: LAB_CICD,
    title: "OWASP Top 10 CI/CD Security Risks lab",
    // The project's pages state no year; 2022 is the year it was published (ruling S-8).
    edition: "2022 edition",
    year: "2022",
    summary: "The ten OWASP Top 10 CI/CD Security Risks: attacks on Nordvik's source control, build pipelines and releases, with the other labs' supply-chain lessons listed under their CI/CD risk.",
    infoLinkLabel: "Read about it on owasp.org",
    listedAs: "CI/CD Top 10",
    groupingLabel: "CI/CD Top 10",
    categories: OWASP_CICD_CATEGORIES,
  },
];
checkLabs(LABS);

/** Every lab's categories, in lab order. */
export const ALL_CATEGORIES: readonly Category[] = LABS.flatMap((l) => l.categories);
