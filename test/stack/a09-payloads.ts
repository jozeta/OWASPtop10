// The A09 lessons' payloads and the evidence each mode leaves on Nordvik Ops · Logs: each lesson's stack test plays its
// own rows, and the Fixed matrix (a09-fixed-matrix.test.ts) imports the table instead of repeating it.

/** The attacker box's address: the `from` every replayed attack logs. */
export const ATTACKER_IP = "10.68.0.20";

/**
 * attack-leaves-no-trace: the search texts the lesson's curls send (A03's UNION, and the spelling that gets past
 * Naive's pattern), a UNION that borrows a product's name, a boolean condition that returns real products, an honest
 * search and a broken query.
 */
export const ATTACK_LEAVES_NO_TRACE = {
  plain: "x' UNION SELECT username, 0, password_hash FROM users -- -",
  commented: "x' UNION/**/SELECT username, 0, password_hash FROM users -- -",
  borrowedName: "x' UNION SELECT 'Wool blanket, fjord blue', 0, password_hash FROM users -- -",
  everyProduct: "wool' OR 1=1 -- -",
  honest: "wool",
  broken: "x'",
} as const;

/** Every row the UNION returns (8 seeded users, no product ends in "x"). */
export const UNION_ROWS = 8;

/** The alert titles the lesson's modes raise. */
export const SEARCH_ALERTS = {
  pattern: "Possible SQL injection in search",
  notProducts: "Search returned rows that aren't products",
  notMatching: "Search returned products its text doesn't match",
  dbError: "Search failed with a database error",
} as const;

/** Fixed's line for one search, as the viewer shows it (after the time): trusted fields first, the input last, quoted. */
export const fixedSearchLine = (q: string, rows: number | "error", from = ATTACKER_IP): string => `INFO shop: search: from=${from} rows=${rows} q=${JSON.stringify(q)}`;

/** Fixed's alert detail for a search whose rows aren't products (`unknown` of them). */
export const notProductsDetail = (q: string, rows = UNION_ROWS, unknown = rows, from = ATTACKER_IP): string => `from=${from} rows=${rows} unknown=${unknown} q=${JSON.stringify(q)}`;

/**
 * secrets-in-logs: Erik's sign-in as his browser posts it (the form's hidden `next` first, P-F4), and each mode's line for
 * it and for his reset link on the portal's Nordvik Ops · Logs (after the time). The secret is the lab's demo password.
 */
export const SECRETS_IN_LOGS = {
  customer: "erik.lund",
  secret: "lingonberry-2021", // secret-scan:allow
  signInLine: {
    vulnerable: "INFO portal: http: POST /login 303 next=invoices&customer=erik.lund&secret=lingonberry-2021", // secret-scan:allow
    naive: "INFO portal: http: POST /login 303 next=invoices&customer=erik.lund&secret=***",
    fixed: "INFO portal: http: POST /login 303 customer=erik.lund",
  },
  /** The reset link's line: Naive keeps the URL's query (the token), Fixed writes the route only. */
  linkLine: {
    naive: /^INFO portal: http: GET \/reset\/choose\?token=([0-9a-f]{64}) 200$/,
    fixed: "INFO portal: http: GET /reset/choose 200 customer=-",
  },
  /** What no Fixed line may hold. */
  fixedNever: [/lingonberry-2021/, /secret=/, /token=/, /[0-9a-f]{64}/],
} as const;
