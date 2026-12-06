// One read of a preferences cookie (A08 insecure-deserialization, R5), in a process of its own: `node --permission
// --allow-fs-read=<app> --allow-fs-read=<vendor> --allow-child-process read-child.ts <mode>`, started by read.ts with
// the cookie's text on stdin. It prints one line, `{"prefs": …}`, the mode's answer or null for a refusal, and then
// does not exit by itself: whatever the read started (the lab payload's one callback) finishes first, and read.ts
// kills the process group at 3 s in any case. Lab plumbing, the same in every mode.
import { READERS, isMode } from "./variants/insecure-deserialization/index.ts";

const fail = (why: string): never => {
  console.error(`prefs read: ${why}`);
  process.exit(2);
};

const mode = process.argv[2] ?? "";
if (!isMode(mode)) fail(`unknown mode ${mode}`);
// Fail closed: without the permission model, or with a permission it must not have, nothing is read.
const perm = process.permission;
if (!perm) fail("not running under --permission");
for (const scope of ["worker", "fs.write"] as const) if (perm.has(scope)) fail(`it has the ${scope} permission`);

const MAX_TEXT = 8 * 1024;
let text = "";
for await (const chunk of process.stdin) {
  text += String(chunk);
  if (text.length > MAX_TEXT) fail("the text is too long");
}

let prefs = null;
try {
  prefs = READERS[mode as keyof typeof READERS](text);
} catch {
  // Text the reader cannot parse is refused like any other.
  prefs = null;
}
process.stdout.write(`${JSON.stringify({ prefs })}\n`);
