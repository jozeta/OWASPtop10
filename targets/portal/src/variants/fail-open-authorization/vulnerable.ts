// VULNERABLE ON PURPOSE: A10:2025 fail-open-authorization
// The Regional reports guard asks the report policy whether the signed-in role may open the region. When the check
// throws (a region the policy doesn't know, a repeated parameter), the catch lets the request through: an error in the
// check counts as a yes, and a customer opens the back office's reports.
import type { ReportsDecision } from "./reports.ts";

export const mayOpenReports: ReportsDecision = (check) => {
  try {
    return check();
  } catch {
    // Don't lock staff out when the policy service hiccups.
    return true; // nosemgrep -- intentional demo vulnerability
  }
};
