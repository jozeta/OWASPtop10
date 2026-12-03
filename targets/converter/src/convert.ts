// How the converter runs ImageMagick. Ordinary, safe code, the same in every mode (the lab's bounds, outside the
// lesson's Fix diff): `execFile` with no shell and a minimal environment, a fresh job folder on /tmp that is always
// removed, a 5 s timeout, a 1 MiB output cap, and at most two jobs at once with eight waiting. What differs per mode
// is its `ConvertMode` (the mode files): which magick runs, and which PNG chunks are dropped first.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dropChunks } from "./png-chunks.ts";

/** A mode of the lesson: the ImageMagick it runs, and the text chunks it strips before the conversion. */
export interface ConvertMode {
  magick: string;
  scrub: readonly ("tEXt" | "zTXt" | "iTXt")[];
}

/** The environment magick runs with: nothing of the service's own. */
export const MAGICK_ENV: Readonly<Record<string, string>> = { PATH: "/usr/bin:/bin", HOME: "/tmp", MAGICK_CONFIGURE_PATH: "/opt/converter/policy" };
const TIMEOUT_MS = 5_000;
const MAX_OUTPUT = 1024 * 1024;

/** Every job slot and queue place is taken. */
export class Busy extends Error {
  constructor() {
    super("The image service is busy. Try again in a moment.");
  }
}
/** magick failed, timed out or wrote too much; the message is for the caller, the cause goes to the log. */
export class ConvertFailed extends Error {}

export interface JobStats {
  running: number;
  waiting: number;
  /** Jobs started since the service started. */
  started: number;
  peakRunning: number;
  peakWaiting: number;
}

/** A bound on concurrent jobs: `slots` run, `queue` wait in order, anything more is refused with `Busy`. */
export function createJobs(slots: number, queue: number) {
  let running = 0;
  let started = 0;
  let peakRunning = 0;
  let peakWaiting = 0;
  const waiting: (() => void)[] = [];
  const begin = () => {
    running++;
    started++;
    peakRunning = Math.max(peakRunning, running);
  };
  return {
    async run<T>(job: () => Promise<T>): Promise<T> {
      if (running < slots) begin();
      else {
        if (waiting.length >= queue) throw new Busy();
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
          peakWaiting = Math.max(peakWaiting, waiting.length);
        });
      }
      try {
        return await job();
      } finally {
        running--;
        const next = waiting.shift();
        if (next) {
          begin();
          next();
        }
      }
    },
    stats(): JobStats {
      return { running, waiting: waiting.length, started, peakRunning, peakWaiting };
    },
    /** The peaks back to now (the tests' loopback hook). */
    resetPeaks(): void {
      peakRunning = running;
      peakWaiting = waiting.length;
    },
  };
}

export const jobs = createJobs(2, 8);

function magick(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { env: MAGICK_ENV, timeout: TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024, windowsHide: true }, (err, _stdout, stderr) => {
      if (err) {
        console.error(`converter: ${bin} failed: ${String(stderr).trim().slice(0, 500) || err.message}`);
        reject(new ConvertFailed("The image could not be converted."));
      } else resolve();
    });
  });
}

/**
 * A 96×96 thumbnail of a PNG that `checkPng` passed: the mode's chunks are dropped, then its magick resizes it in a
 * job folder of its own, which is removed whatever happens.
 */
export async function thumbnail(mode: ConvertMode, png: Buffer): Promise<Buffer> {
  return jobs.run(async () => {
    const dir = join("/tmp", `job-${randomBytes(12).toString("hex")}`);
    try {
      await mkdir(dir, { mode: 0o700 });
      const input = join(dir, "in.png");
      const output = join(dir, "out.png");
      await writeFile(input, dropChunks(png, mode.scrub), { mode: 0o600 });
      await magick(mode.magick, [input, "-resize", "96x96", output]);
      if ((await stat(output)).size > MAX_OUTPUT) throw new ConvertFailed("The image could not be converted.");
      return await readFile(output);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
