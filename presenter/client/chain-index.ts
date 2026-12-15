// Reads the hidden chain index the server renders (`<ol hidden data-chain-index>`, views/chains.ts: one `li` per chain
// with its chapters' lessons in order, values from the trusted content), so the client needs no API. chain-model.ts's
// chainEntries drops anything malformed.
import { chainEntries } from "./chain-model.ts";
import type { ChainEntry, ChainRow } from "./chain-model.ts";

export function readChainIndex(root: ParentNode): ChainEntry[] {
  const rows: ChainRow[] = [];
  for (const li of root.querySelectorAll<HTMLElement>("[data-chain-index] > li")) {
    rows.push({
      id: li.dataset["chain"],
      title: li.dataset["title"],
      chapters: [...li.querySelectorAll<HTMLElement>(":scope > ol > li")].map((ch) => ({ n: ch.dataset["n"], lesson: ch.dataset["lesson"] })),
    });
  }
  return chainEntries(rows);
}
