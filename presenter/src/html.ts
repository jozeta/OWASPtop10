export interface SafeHtml {
  readonly __html: string;
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

function isSafeHtml(v: unknown): v is SafeHtml {
  return typeof v === "object" && v !== null && "__html" in v && typeof v.__html === "string";
}

function render(value: unknown): string {
  if (value === null || value === undefined || value === false) return "";
  if (Array.isArray(value)) return value.map(render).join("");
  if (isSafeHtml(value)) return value.__html;
  return escapeHtml(String(value));
}

/** Auto-escaping template tag: interpolated values are escaped unless they are SafeHtml. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0]!;
  values.forEach((v, i) => {
    out += render(v) + strings[i + 1]!;
  });
  return { __html: out };
}

/** Marks a string as trusted HTML. Only for output of content/render.ts. */
export function raw(trustedHtml: string): SafeHtml {
  return { __html: trustedHtml };
}
