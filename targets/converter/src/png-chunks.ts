// The converter's PNG checks and chunk drop. Ordinary, safe code: every upload passes `checkPng` before ImageMagick
// sees it, in every mode (the lab's bounds, outside the lesson's Fix diff). The Naive mode's tEXt scrubber is
// `dropChunks(png, ["tEXt"])`, called with the types its mode file names.
import { crc32 } from "node:zlib";

/** At most 512 KiB per upload. */
export const MAX_BYTES = 512 * 1024;
/** At most 1024 pixels on a side (policy.xml says the same to ImageMagick; a 1024×1024 conversion fits in memory). */
export const MAX_SIDE = 1024;
/** At most 64 chunks, IHDR and IEND included. */
export const MAX_CHUNKS = 64;

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const NOT_PNG = "That is not a PNG image.";

export type PngCheck = { ok: true; width: number; height: number } | { ok: false; reason: string };

export interface Chunk {
  type: string;
  /** The chunk's data. */
  data: Buffer;
  /** The whole chunk as stored: length, type, data and CRC. */
  bytes: Buffer;
}

/**
 * The chunks of a PNG, in order, up to and including IEND; null when the signature is wrong, a chunk runs past the
 * end, a CRC does not match, there are more than `limit` chunks, or anything follows IEND.
 */
function readChunks(buf: Buffer, limit: number): Chunk[] | null | "too many" {
  if (buf.length < SIGNATURE.length || !buf.subarray(0, SIGNATURE.length).equals(SIGNATURE)) return null;
  const chunks: Chunk[] = [];
  let at = SIGNATURE.length;
  while (at < buf.length) {
    if (chunks.length === limit) return "too many";
    if (at + 12 > buf.length) return null;
    const length = buf.readUInt32BE(at);
    const end = at + 12 + length;
    if (length > 0x7fffffff || end > buf.length) return null;
    const type = buf.toString("latin1", at + 4, at + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) return null;
    if (crc32(buf.subarray(at + 4, end - 4)) !== buf.readUInt32BE(end - 4)) return null;
    chunks.push({ type, data: buf.subarray(at + 8, end - 4), bytes: buf.subarray(at, end) });
    at = end;
    if (type === "IEND") return at === buf.length ? chunks : null;
  }
  return null;
}

/** The chunks of a PNG that `checkPng` passed. */
export function chunksOf(buf: Buffer): Chunk[] {
  const chunks = readChunks(buf, Number.MAX_SAFE_INTEGER);
  if (!Array.isArray(chunks)) throw new Error("not a whole PNG");
  return chunks;
}

/** Whether `buf` is a whole PNG within the lab's bounds, and its size. */
export function checkPng(buf: Buffer): PngCheck {
  if (buf.length > MAX_BYTES) return { ok: false, reason: "The image is larger than 512 KiB." };
  const chunks = readChunks(buf, MAX_CHUNKS);
  if (chunks === "too many") return { ok: false, reason: "The image has too many chunks." };
  const head = chunks?.[0];
  if (!chunks || head?.type !== "IHDR" || head.data.length !== 13) return { ok: false, reason: NOT_PNG };
  const width = head.data.readUInt32BE(0);
  const height = head.data.readUInt32BE(4);
  if (width === 0 || height === 0) return { ok: false, reason: NOT_PNG };
  if (width > MAX_SIDE || height > MAX_SIDE) return { ok: false, reason: "The image is larger than 1024×1024 pixels." };
  return { ok: true, width, height };
}

/** The same PNG without the chunks of the given types; every other chunk is kept byte for byte. */
export function dropChunks(buf: Buffer, types: readonly string[]): Buffer {
  if (types.length === 0) return buf;
  const drop = new Set(types);
  return Buffer.concat([SIGNATURE, ...chunksOf(buf).filter((c) => !drop.has(c.type)).map((c) => c.bytes)]);
}
