// The CI/CD lab's pipeline runs (rulings S-3, P-F1, P-F8): lab plumbing, the same in every mode. The forge decides
// everything a lesson teaches (which pipeline file, which secrets) and sends the build server one run: a lesson, a mode,
// a commit, the steps, and the secrets with their values (the builder keeps no secret table, so a build step can't
// read one). The build server fetches the commit's archive from the forge, unpacks it into the build's fresh folder and
// runs the steps there under the usual bounds (build.ts).
//  - The request: JSON of at most RUN_BODY_MAX bytes, exactly `lesson`, `mode`, `sha`, `steps` (1 to MAX_STEPS argv
//    lists, each at most ARGV_MAX bytes, no NUL) and `secrets` (at most MAX_SECRETS upper-case names, none that changes
//    how a program starts or where it looks, each value at most SECRET_VALUE_MAX characters).
//  - The archive: at most ARCHIVE_MAX bytes from FORGE_URL, no redirect, fetched with the run's single-use `ticket`
//    (the forge archives a commit only for the run it issued that ticket to). Unpacked here, not by tar: regular files and
//    folders only, no link of any kind, no absolute path, no `.` or `..` segment, no entry twice, at most MAX_ENTRIES;
//    each file is created new (never through an existing path), 0600, or 0700 when the archive marks it executable.
import { mkdirSync, openSync, writeSync, closeSync, constants } from "node:fs";
import { join } from "node:path";

export const RUN_BODY_MAX = 16 * 1024;
export const ARCHIVE_MAX = 512 * 1024;
export const MAX_STEPS = 10;
export const ARGV_MAX = 512;
export const MAX_SECRETS = 8;
export const SECRET_VALUE_MAX = 256;
export const MAX_ENTRIES = 1000;
const PATH_MAX = 1024;
const ARCHIVE_TIMEOUT_MS = 5_000;

const MODES = ["vulnerable", "naive", "fixed"];
const LESSON = /^[a-z0-9-]{1,40}$/;
const SHA = /^[0-9a-f]{40}$/;
/** The forge's single-use ticket for this run's archive (fix round 1): 128 random bits, hex. */
const TICKET = /^[0-9a-f]{32}$/;
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,31}$/;
/** Names a secret may not take: the build's own variables, and those that change how a program starts or links. */
const RESERVED = /^(PATH|HOME|SHELL|ENV|BASH_ENV|IFS|NODE_OPTIONS|NODE_PATH|LD_.*|DYLD_.*|NPM_CONFIG_.*|GIT_.*)$/;

export interface RunRequest {
  lesson: string;
  mode: string;
  sha: string;
  steps: string[][];
  secrets: Record<string, string>;
  /** Sent back with the archive fetch: the forge archives the commit once, for this run only. */
  ticket: string;
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** The run a body asks for, or the reason it is refused (one line). */
export function parseRunRequest(text: string): RunRequest | string {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return "The body is not JSON.";
  }
  if (!isPlain(v)) return "Send a JSON object.";
  const keys = Object.keys(v).sort().join(",");
  if (keys !== "lesson,mode,secrets,sha,steps,ticket") return "Send exactly lesson, mode, sha, steps, secrets and ticket.";
  const { lesson, mode, sha, steps, secrets, ticket } = v;
  if (typeof ticket !== "string" || !TICKET.test(ticket)) return "ticket is not a run ticket.";
  if (typeof lesson !== "string" || !LESSON.test(lesson)) return "lesson is not a lesson id.";
  if (typeof mode !== "string" || !MODES.includes(mode)) return "mode is not vulnerable, naive or fixed.";
  if (typeof sha !== "string" || !SHA.test(sha)) return "sha is not a commit id.";
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_STEPS) return `steps is a list of 1 to ${MAX_STEPS} steps.`;
  const argvs: string[][] = [];
  for (const step of steps) {
    if (!Array.isArray(step) || step.length === 0 || !step.every((a): a is string => typeof a === "string" && !a.includes("\0"))) return "Each step is a non-empty list of strings.";
    if (Buffer.byteLength(step.join(" ")) > ARGV_MAX) return `A step is at most ${ARGV_MAX} bytes.`;
    argvs.push([...step]);
  }
  if (!isPlain(secrets)) return "secrets is an object of names and values.";
  const names = Object.keys(secrets);
  if (names.length > MAX_SECRETS) return `At most ${MAX_SECRETS} secrets.`;
  const out: Record<string, string> = {};
  for (const name of names) {
    const value = secrets[name];
    if (!SECRET_NAME.test(name) || RESERVED.test(name)) return `${name.slice(0, 40)} can't be a secret's name.`;
    if (typeof value !== "string" || value.length > SECRET_VALUE_MAX || value.includes("\0")) return `The secret ${name} is not a short string.`;
    out[name] = value;
  }
  return { lesson, mode, sha, steps: argvs, secrets: out, ticket };
}

/** The archive can't be unpacked safely: nothing of it is used. */
export class UnpackRefused extends Error {}

const refuse = (why: string): never => {
  throw new UnpackRefused(why);
};

const field = (h: Buffer, at: number, len: number): string => {
  const raw = h.subarray(at, at + len);
  const nul = raw.indexOf(0);
  return (nul === -1 ? raw : raw.subarray(0, nul)).toString("utf8");
};
const octalField = (h: Buffer, at: number, len: number): number => {
  const s = field(h, at, len).trim();
  if (!/^[0-7]{1,12}$/.test(s)) refuse("The archive has a header it can't read.");
  return parseInt(s, 8);
};

/** The records of a pax header (`<len> <key>=<value>\n`…). */
function paxRecords(data: Buffer): Map<string, string> {
  const records = new Map<string, string>();
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    if (space === -1) refuse("The archive has a pax header it can't read.");
    const len = Number(data.subarray(at, space).toString("ascii"));
    if (!Number.isInteger(len) || len <= space - at + 1 || at + len > data.length) refuse("The archive has a pax header it can't read.");
    const record = data.subarray(space + 1, at + len - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (eq <= 0) refuse("The archive has a pax header it can't read.");
    records.set(record.slice(0, eq), record.slice(eq + 1));
    at += len;
  }
  return records;
}

/** A relative path of plain segments, or a refusal. */
function safePath(name: string): string[] {
  if (name === "" || name.length > PATH_MAX || name.includes("\0") || name.includes("\\")) refuse("The archive has an entry with a name it can't use.");
  if (name.startsWith("/")) refuse("The archive has an absolute path.");
  const parts = name.replace(/\/+$/, "").split("/");
  for (const p of parts) {
    if (p === "..") refuse("The archive has a path with `..`.");
    if (p === "" || p === ".") refuse("The archive has an entry with a name it can't use.");
  }
  return parts;
}

/**
 * Unpacks a tar (as `git archive --format=tar` makes it) into `dir`, which must be empty: regular files and folders
 * only. Throws UnpackRefused for anything else (what was written so far stays in `dir`, which the build removes).
 */
export function unpackTar(archive: Buffer, dir: string): { files: number } {
  const seen = new Map<string, "file" | "dir">();
  let at = 0;
  let entries = 0;
  let files = 0;
  let nextPath: string | undefined;
  for (;;) {
    if (at + 512 > archive.length) refuse("The archive ends early.");
    const h = archive.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    // The checksum: the header's bytes summed with its own field read as spaces.
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i]!;
    if (octalField(h, 148, 8) !== sum) refuse("The archive has a header with a wrong checksum.");
    const type = String.fromCharCode(h[156]!);
    const size = octalField(h, 124, 12);
    const dataEnd = at + 512 + size;
    if (dataEnd > archive.length) refuse("The archive ends early.");
    const data = archive.subarray(at + 512, dataEnd);
    at = at + 512 + Math.ceil(size / 512) * 512;
    if (++entries > MAX_ENTRIES) refuse(`The archive has more than ${MAX_ENTRIES} entries.`);
    if (type === "g") continue;
    if (type === "x") {
      const records = paxRecords(data);
      for (const key of records.keys()) if (key !== "path" && key !== "mtime" && key !== "comment") refuse(`The archive's pax header sets ${key.slice(0, 40)}, which the build server doesn't take.`);
      nextPath = records.get("path");
      continue;
    }
    if (type === "1" || type === "2") refuse("The archive holds a link.");
    if (type !== "0" && type !== "\0" && type !== "5") refuse("The archive holds something that is not a file or a folder.");
    const prefix = field(h, 345, 155);
    const name = nextPath ?? (prefix ? `${prefix}/${field(h, 0, 100)}` : field(h, 0, 100));
    nextPath = undefined;
    const parts = safePath(name);
    // Every folder on the way is a folder of this archive (made here), never a file of it.
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/");
      if (seen.get(parent) === "file") refuse("The archive puts an entry inside a file.");
      if (!seen.has(parent)) {
        mkdirSync(join(dir, parent), { mode: 0o700 });
        seen.set(parent, "dir");
      }
    }
    const path = parts.join("/");
    if (type === "5") {
      if (seen.get(path) === "file") refuse("The archive names an entry twice.");
      if (!seen.has(path)) mkdirSync(join(dir, path), { mode: 0o700 });
      seen.set(path, "dir");
      continue;
    }
    if (seen.has(path)) refuse("The archive names an entry twice.");
    seen.set(path, "file");
    const mode = (octalField(h, 100, 8) & 0o111) !== 0 ? 0o700 : 0o600;
    const fd = openSync(join(dir, path), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
    try {
      let written = 0;
      while (written < data.length) written += writeSync(fd, data, written);
    } finally {
      closeSync(fd);
    }
    files++;
  }
  return { files };
}

export type Fetched = { ok: true; archive: Buffer } | { ok: false; status: number };

/** The commit's archive from the forge: at most ARCHIVE_MAX bytes, no redirect, a few seconds. */
export async function fetchArchive(forgeUrl: string, r: Pick<RunRequest, "lesson" | "mode" | "sha" | "ticket">): Promise<Fetched> {
  let res: Response;
  try {
    res = await fetch(`${forgeUrl}/archive/${r.lesson}/${r.mode}/${r.sha}.tar?run=${r.ticket}`, { redirect: "manual", signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS) });
  } catch {
    return { ok: false, status: 0 };
  }
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel();
    return { ok: false, status: res.status };
  }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > ARCHIVE_MAX) {
        await res.body.cancel().catch(() => undefined);
        return { ok: false, status: 413 };
      }
      chunks.push(Buffer.from(chunk));
    }
  } catch {
    return { ok: false, status: 0 };
  }
  return { ok: true, archive: Buffer.concat(chunks) };
}
