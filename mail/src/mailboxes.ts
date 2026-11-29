// The customers' mailboxes at Fjordpost, their mail provider: one per portal customer, each with
// its own demo password. Fake demo values; a reader of the lessons knows them. They look like real
// people's passwords (the room reads them in the Victim pane), and none is in any wordlist
// (test/unit/a07-wordlists.test.ts). The addresses are packages/trace/src/mailboxes.ts's
// MAILBOX_ADDRESSES (test/unit/mail-store.test.ts); this image doesn't ship that package.
export const MAILBOXES: Record<string, string> = {
  "admin@nordvik.example": "postmaster-Fjord-19", // secret-scan:allow
  "erik.lund@nordvik.example": "kanelbulle-88", // secret-scan:allow
  "anna.berg@nordvik.example": "lingon-sylt-12", // secret-scan:allow
  "sofia.nyman@nordvik.example": "skargard-sol-3", // secret-scan:allow
  "lars.holm@nordvik.example": "hamnkrog-41", // secret-scan:allow
};

/** An address as the mailboxes are keyed: trimmed, lower case. */
export const normalAddress = (address: string): string => address.trim().toLowerCase();

export const isMailbox = (address: string): boolean => Object.hasOwn(MAILBOXES, normalAddress(address));
