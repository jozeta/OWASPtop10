// VULNERABLE ON PURPOSE: A10:2025 fail-open-authorization
// The naive fix denies on the error it expected, a region the policy doesn't know. Any other error still lets the
// request through: a repeated `region` parameter arrives as an array, its `trim()` throws a TypeError, and the guard
// allows.
import { PolicyLookupError } from "./reports.ts";
import type { ReportsDecision } from "./reports.ts";

export const mayOpenReports: ReportsDecision = (check) => {
  try {
    return check();
  } catch (err) {
    // An unknown region is refused; anything else is the policy service having a bad moment.
    if (err instanceof PolicyLookupError) return false;
    return true; // nosemgrep -- intentional demo vulnerability
  }
};
