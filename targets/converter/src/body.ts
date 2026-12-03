// How the converter reads an upload's body (ordinary, safe code; the lab's bound, the same in every mode).
import type { IncomingMessage } from "node:http";

/**
 * The request body, at most `limit` bytes. Null past the limit (the rest is read away and dropped) and when the
 * client goes away before the end, so no job starts on half an image.
 */
export function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    let done = false;
    const settle = (value: Buffer | null) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on("data", (part: Buffer) => {
      if (done) return;
      size += part.length;
      if (size > limit) {
        req.removeAllListeners("data");
        req.resume();
        settle(null);
        return;
      }
      parts.push(part);
    });
    req.on("end", () => settle(Buffer.concat(parts)));
    // After `end` this changes nothing; before it, the client aborted.
    req.on("close", () => settle(null));
    req.on("error", (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}
