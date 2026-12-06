// A customer's display preferences, as the portal keeps them in its `nordvik_prefs` cookie (A08
// insecure-deserialization): the theme (standard or high contrast, both light) and the invoice language. Ordinary, safe code shared by the modes and the
// server; how a mode turns the cookie's text into Prefs is the lesson (variants/insecure-deserialization).

export interface Prefs {
  theme: "light" | "contrast";
  lang: "sv" | "en";
}

export const THEMES: readonly string[] = ["light", "contrast"];
export const LANGS: readonly string[] = ["sv", "en"];
export const DEFAULT_PREFS: Readonly<Prefs> = { theme: "light", lang: "sv" };

/** Exactly a Prefs value: an object with a known theme and language and nothing else (the server checks every answer with it). */
export function isPrefs(value: unknown): value is Prefs {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  const v = value as Record<string, unknown>;
  return keys.length === 2 && keys[0] === "lang" && keys[1] === "theme" && THEMES.includes(v["theme"] as string) && LANGS.includes(v["lang"] as string);
}

/** What a read object comes to: its theme and language where they are known values, the defaults elsewhere; null for no object. */
export function prefsOf(value: unknown): Prefs | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  return { theme: v["theme"] === "contrast" ? "contrast" : "light", lang: v["lang"] === "en" ? "en" : "sv" };
}
