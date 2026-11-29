/**
 * The customers' Fjordpost mailboxes, by address: the only text a lesson's `victim-mail` fence may
 * hold (the parser checks it, and the presenter's client checks it again before it builds the
 * mailbox's sign-in URL). mail/src/mailboxes.ts keys its passwords by the same addresses
 * (test/unit/mail-store.test.ts compares them).
 */
export const MAILBOX_ADDRESSES = [
  "admin@nordvik.example",
  "erik.lund@nordvik.example",
  "anna.berg@nordvik.example",
  "sofia.nyman@nordvik.example",
  "lars.holm@nordvik.example",
] as const;

export type MailboxAddress = (typeof MAILBOX_ADDRESSES)[number];

/** True for exactly one of the addresses, as written there (no other case, no spaces). */
export const isMailboxAddress = (text: string): text is MailboxAddress => (MAILBOX_ADDRESSES as readonly string[]).includes(text);
