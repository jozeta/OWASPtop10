// The OWASP Top 10 lab's own categories (2021 edition): the lab in labs.ts lists these.
import type { Category } from "./labs.ts";

function category(id: string, name: string, summary: string, slug = name.replace(/ /g, "_")): Category {
  return {
    id,
    name,
    summary,
    infoUrl: `https://owasp.org/Top10/${id}_2021-${slug}/`,
    icon: id.toLowerCase(),
  };
}

export const OWASP_TOP10_2021_CATEGORIES: readonly Category[] = [
  category("A01", "Broken Access Control", "Users can act outside their intended permissions, such as reading or changing other people's data."),
  category("A02", "Cryptographic Failures", "Sensitive data is exposed because encryption is missing, weak or misused."),
  category("A03", "Injection", "Untrusted input is interpreted as part of a query or command instead of as plain data."),
  category("A04", "Insecure Design", "The feature is flawed by design, so no amount of correct code can make it safe."),
  category("A05", "Security Misconfiguration", "Defaults, debug features or open settings leave a system exposed."),
  category("A06", "Vulnerable and Outdated Components", "The application depends on libraries or services with known, unpatched flaws."),
  category("A07", "Identification and Authentication Failures", "Weak login, session or credential handling lets attackers impersonate users."),
  category("A08", "Software and Data Integrity Failures", "Code, updates or data are trusted without verifying where they came from or whether they were altered."),
  category("A09", "Security Logging and Monitoring Failures", "Attacks go unnoticed because events are not logged, or nobody watches the logs."),
  category("A10", "Server-Side Request Forgery", "The server fetches a URL supplied by the user, letting attackers reach internal systems.", "Server-Side_Request_Forgery_%28SSRF%29"),
];
