// The mail catcher's messages, in memory: a restart (Reset) empties every mailbox.
import { randomUUID } from "node:crypto";
import { isMailbox, normalAddress } from "./mailboxes.ts";

export interface Message { id: string; from: string; to: string; subject: string; text: string; at: number }
export interface Store { add(m: Omit<Message, "id" | "at">): Message | undefined; inbox(address: string, limit?: number): Message[] }

/**
 * Newest first, by arrival: a later message is listed before an earlier one even when the clock
 * gives both the same `at`. Each mailbox keeps its latest `perMailbox` messages. Mail to an address
 * that has no mailbox is dropped (`add` returns undefined).
 */
export function createStore(perMailbox = 50): Store {
  const boxes = new Map<string, Message[]>();
  return {
    add(m) {
      const to = normalAddress(m.to);
      if (!isMailbox(to)) return undefined;
      const message: Message = { id: randomUUID(), from: m.from, to, subject: m.subject, text: m.text, at: Date.now() };
      const box = boxes.get(to) ?? [];
      box.unshift(message);
      if (box.length > perMailbox) box.length = perMailbox;
      boxes.set(to, box);
      return message;
    },
    inbox(address, limit = perMailbox) {
      return (boxes.get(normalAddress(address)) ?? []).slice(0, Math.max(0, limit));
    },
  };
}
