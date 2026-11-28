// The customers' mailboxes at Fjordpost, their mail provider: one per portal customer, each with
// its own demo password. Fake demo values; a reader of the lessons knows them.
export const MAILBOXES: Record<string, string> = {
  "admin@nordvik.example": "admin-mail-demo-only", // secret-scan:allow
  "erik.lund@nordvik.example": "erik-mail-demo-only", // secret-scan:allow
  "anna.berg@nordvik.example": "anna-mail-demo-only", // secret-scan:allow
  "sofia.nyman@nordvik.example": "sofia-mail-demo-only", // secret-scan:allow
  "lars.holm@nordvik.example": "lars-mail-demo-only", // secret-scan:allow
};

/** An address as the mailboxes are keyed: trimmed, lower case. */
export const normalAddress = (address: string): string => address.trim().toLowerCase();

export const isMailbox = (address: string): boolean => Object.hasOwn(MAILBOXES, normalAddress(address));
