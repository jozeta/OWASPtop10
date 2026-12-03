// Nordvik's image service (A06 imagemagick-file-read): the portal sends it a customer's uploaded PNG and gets back a
// 96×96 thumbnail made by ImageMagick. On nordvik at CONVERTER_LISTEN (10.68.0.17:4100), behind the a06 profile.
//  - POST /convert/<mode>: only from CONVERTER_CLIENTS (the portal's 10.68.0.12), `image/png`, at most 512 KiB, checked
//    by checkPng before magick runs; the answer is the thumbnail.
//  - GET /version/<mode>: `ImageMagick <x.y.z-n>`, the version that mode runs, read once at start from `magick
//    -version` (the portal's third-party-notices.txt names it).
//  - GET /healthz: `ok`.
// It holds no state: every job has a folder of its own on /tmp, removed afterwards. Its loopback listener (the same
// port on 127.0.0.1) answers the tests' `GET /__jobs` and `POST /__jobs/reset` only. Ordinary, safe code: the lesson's
// flaw is the magick a mode file names.
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Busy, ConvertFailed, MAGICK_ENV, jobs, thumbnail } from "./convert.ts";
import { MAX_BYTES, checkPng } from "./png-chunks.ts";
import { MODES } from "./variants/imagemagick-file-read/index.ts";

function fail(message: string): never {
  console.error(`converter: ${message}; refusing to start.`);
  process.exit(1);
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const listen = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(process.env["CONVERTER_LISTEN"] ?? "");
if (!listen || listen[1] === "0.0.0.0" || listen[1]!.startsWith("127.")) fail("CONVERTER_LISTEN must be <its nordvik IPv4 address>:<port>");
const host = listen[1]!;
const port = Number(listen[2]);
const clients = new Set((process.env["CONVERTER_CLIENTS"] ?? "").split(",").map((c) => c.trim()).filter(Boolean));
if (clients.size === 0 || [...clients].some((c) => !IPV4.test(c) || c === "0.0.0.0")) fail("CONVERTER_CLIENTS must list the IPv4 addresses that may convert");

type ModeName = keyof typeof MODES;
const isMode = (m: string): m is ModeName => Object.hasOwn(MODES, m);

// Each mode's ImageMagick version, as its own magick prints it; the path must name the same version.
const VERSIONS = {} as Record<ModeName, string>;
for (const [name, mode] of Object.entries(MODES) as [ModeName, (typeof MODES)[ModeName]][]) {
  let out: string;
  try {
    out = execFileSync(mode.magick, ["-version"], { env: MAGICK_ENV, timeout: 5_000, encoding: "utf8" });
  } catch (err) {
    fail(`${mode.magick} -version failed: ${(err as Error).message}`);
  }
  const version = /^Version: ImageMagick (\d+\.\d+\.\d+-\d+) /m.exec(out)?.[1];
  if (!version || !mode.magick.includes(`/imagemagick-${version}/`)) fail(`${mode.magick} reports ${version ?? "no version"}`);
  VERSIONS[name] = version;
}

const sourceOf = (req: IncomingMessage): string => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

function answer(res: ServerResponse, status: number, body: string | Buffer, type = "text/plain; charset=utf-8"): void {
  res.writeHead(status, {
    "content-type": type,
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  });
  res.end(body);
}

/** The request body, at most `limit` bytes (null past it: the rest is not read). */
function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (part: Buffer) => {
      size += part.length;
      if (size > limit) {
        req.removeAllListeners("data");
        req.resume();
        resolve(null);
        return;
      }
      parts.push(part);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}

async function convert(req: IncomingMessage, res: ServerResponse, mode: ModeName): Promise<void> {
  if (!clients.has(sourceOf(req))) return answer(res, 403, "Forbidden\n");
  if ((req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() !== "image/png") return answer(res, 415, "Send the image as image/png.\n");
  const declared = Number(req.headers["content-length"] ?? "0");
  // The rest of an oversized body is left to Node, which discards it after the answer (bounded by requestTimeout).
  const tooLarge = () => answer(res, 413, "The image is larger than 512 KiB.\n");
  if (declared > MAX_BYTES) return tooLarge();
  const body = await readBody(req, MAX_BYTES);
  if (body === null) return tooLarge();
  const checked = checkPng(body);
  if (!checked.ok) return answer(res, 400, `${checked.reason}\n`);
  try {
    answer(res, 200, await thumbnail(MODES[mode], body), "image/png");
  } catch (err) {
    if (err instanceof Busy) return answer(res, 503, `${err.message}\n`);
    if (err instanceof ConvertFailed) return answer(res, 422, `${err.message}\n`);
    console.error(err);
    answer(res, 500, "Something went wrong.\n");
  }
}

const server = createServer({ maxHeaderSize: 8 * 1024, requestTimeout: 15_000, headersTimeout: 5_000 }, (req, res) => {
  const path = (req.url ?? "").split("?")[0]!;
  const m = /^\/(convert|version)\/([a-z]+)$/.exec(path);
  if (req.method === "GET" && path === "/healthz") return answer(res, 200, "ok\n");
  if (m && isMode(m[2]!)) {
    if (m[1] === "version" && req.method === "GET") return answer(res, 200, `ImageMagick ${VERSIONS[m[2]]}\n`);
    if (m[1] === "convert" && req.method === "POST") {
      convert(req, res, m[2]).catch((err: unknown) => {
        console.error(err);
        if (!res.headersSent) answer(res, 500, "Something went wrong.\n");
      });
      return;
    }
    return answer(res, 405, "Method not allowed\n");
  }
  answer(res, 404, "Not found\n");
});
server.listen(port, host, () => console.log(`converter on ${host}:${port}`));

// The tests' look at the job bound, on loopback only (inside the container).
const status = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/__jobs") return answer(res, 200, JSON.stringify(jobs.stats()), "application/json");
  if (req.method === "POST" && req.url === "/__jobs/reset") {
    jobs.resetPeaks();
    return answer(res, 200, "ok\n");
  }
  answer(res, 404, "Not found\n");
});
status.listen(port, "127.0.0.1", () => console.log(`converter status on 127.0.0.1:${port}`));
