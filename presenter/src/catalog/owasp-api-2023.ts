// The OWASP API Security Top 10 (2023) lab's categories. Most of its lessons are the OWASP labs' own, cross-listed by
// id under their API number (each lesson keeps one home); `lessons` is each category's list in teaching order. A
// lesson whose home is an API category lives in content/<id>/ and must be in its category's list too.
import type { Category } from "./labs.ts";

function category(n: number, name: string, slug: string, icon: string, summary: string, lessons: readonly string[]): Category {
  return { id: `API${n}-2023`, name, summary, infoUrl: `https://owasp.org/API-Security/editions/2023/en/${slug}/`, icon, lessons };
}

export const OWASP_API_2023_CATEGORIES: readonly Category[] = [
  category(1, "Broken Object Level Authorization", "0xa1-broken-object-level-authorization", "a01", "An API returns or changes an object by the id the caller sends, without checking it is theirs.", [
    "idor-invoice-id",
    "horizontal-password",
  ]),
  category(2, "Broken Authentication", "0xa2-broken-authentication", "a07", "Tokens, sign-ins, codes and resets that an attacker can forge, guess or skip.", [
    "jwt-alg-none",
    "jwt-weak-secret",
    "credential-stuffing",
    "predictable-reset-token",
    "mfa-code-brute-force",
    "mfa-step-skipped",
  ]),
  category(3, "Broken Object Property Level Authorization", "0xa3-broken-object-property-level-authorization", "a01", "An API exposes or accepts object fields the caller should never see or set.", [
    "idor-uuid-leak",
    "mass-assignment",
    "client-trusted-price",
  ]),
  category(4, "Unrestricted Resource Consumption", "0xa4-unrestricted-resource-consumption", "a04", "Nothing limits how often a caller may spend the API's resources, or the money they cost.", [
    "sms-cost-amplification",
  ]),
  category(5, "Broken Function Level Authorization", "0xa5-broken-function-level-authorization", "a01", "An API's administrative functions answer callers who aren't administrators.", [
    "vertical-admin-api",
    "missing-function-check",
    "fail-open-authorization",
  ]),
  category(6, "Unrestricted Access to Sensitive Business Flows", "0xa6-unrestricted-access-to-sensitive-business-flows", "a04", "A business flow trusts that callers use it once, in order and at human speed.", [
    "coupon-stacking",
    "gift-card-race",
    "checkout-step-skip",
    "points-after-refund",
  ]),
  category(7, "Server Side Request Forgery", "0xa7-server-side-request-forgery", "a10", "The API fetches a URL the caller supplies and reaches systems the caller can't.", [
    "ssrf-link-preview",
    "ssrf-cloud-metadata",
    "ssrf-port-scan",
    "ssrf-blind-callback",
    "ssrf-ip-encoding",
    "ssrf-redirect",
    "ssrf-file-read",
    "ssrf-gopher-redis",
  ]),
  category(8, "Security Misconfiguration", "0xa8-security-misconfiguration", "a05", "Settings and error handling expose the API to other origins or reveal its internals.", [
    "cors-reflect-origin",
    "verbose-errors",
  ]),
  category(9, "Improper Inventory Management", "0xa9-improper-inventory-management", "a06", "Old or undocumented API versions keep answering after everyone forgot them.", [
    "shadow-api-version",
  ]),
  category(10, "Unsafe Consumption of APIs", "0xaa-unsafe-consumption-of-apis", "a08", "The API trusts what a third party sends it without checking who sent it.", [
    "unsigned-webhook",
  ]),
];
