// Fixed: the guard fails closed. Only a check that answers yes opens the page; any error the check throws, expected or
// not, is a denial, and it goes to the server's log so someone can look into it.
import type { ReportsDecision } from "./reports.ts";

export const mayOpenReports: ReportsDecision = (check) => {
  try {
    return check();
  } catch (err) {
    const name = err instanceof Error ? err.name : "error";
    console.error(`reports: policy check failed (${name}), access denied`);
    return false;
  }
};
