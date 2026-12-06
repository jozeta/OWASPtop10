// The cookie is data, never code: JSON.parse (which makes only strings, numbers, booleans, arrays and objects), then
// an allowlist of the two keys and their values. Anything else is refused whole, and the portal resets the cookie.
import { LANGS, THEMES } from "../../prefs.ts";
import type { Prefs } from "../../prefs.ts";

export function readPrefs(text: string): Prefs | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { theme = "light", lang = "sv", ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  if (!THEMES.includes(theme as string) || !LANGS.includes(lang as string)) return null;
  return { theme, lang } as Prefs;
}
