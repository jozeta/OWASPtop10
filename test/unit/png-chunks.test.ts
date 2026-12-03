// A06 imagemagick-file-read: the converter's PNG checks (the lab's bounds, the same in every mode) and the Naive
// scrubber's chunk drop. Every upload is checked before `magick` runs: the PNG signature, IHDR first, every chunk
// whole with its CRC, at most 64 chunks, 1024×1024 pixels and 512 KiB.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { MAX_BYTES, MAX_CHUNKS, MAX_SIDE, checkPng, chunksOf, dropChunks } from "../../targets/converter/src/png-chunks.ts";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}
function ihdr(width: number, height: number): Buffer {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(width, 0);
  d.writeUInt32BE(height, 4);
  d[8] = 8; // bit depth
  d[9] = 0; // greyscale
  return chunk("IHDR", d);
}
/** A grey PNG of `width`×`height` with the given chunks between IHDR and IDAT. */
function png(width: number, height: number, extra: Buffer[] = []): Buffer {
  const raw = Buffer.alloc((width + 1) * height);
  return Buffer.concat([SIGNATURE, ihdr(width, height), ...extra, chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const text = (type: "tEXt" | "zTXt" | "iTXt", value: string): Buffer => {
  const key = Buffer.from("profile\0", "latin1");
  if (type === "tEXt") return chunk(type, Buffer.concat([key, Buffer.from(value)]));
  if (type === "zTXt") return chunk(type, Buffer.concat([key, Buffer.from([0]), deflateSync(Buffer.from(value))]));
  return chunk(type, Buffer.concat([key, Buffer.from([0, 0, 0, 0]), Buffer.from(value)]));
};

test("the bounds are the lab's: 512 KiB, 1024×1024 pixels and 64 chunks", () => {
  assert.equal(MAX_BYTES, 512 * 1024);
  assert.equal(MAX_SIDE, 1024);
  assert.equal(MAX_CHUNKS, 64);
});

test("a plain PNG passes with its size; so does one at exactly 1024×1024", () => {
  assert.deepEqual(checkPng(png(8, 8)), { ok: true, width: 8, height: 8 });
  assert.deepEqual(checkPng(png(1024, 1024)), { ok: true, width: 1024, height: 1024 });
  assert.deepEqual(checkPng(png(8, 8, [text("tEXt", "/etc/passwd")])), { ok: true, width: 8, height: 8 });
});

test("anything that is not a whole PNG is refused, with a reason", () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="text:/etc/passwd"/></svg>');
  const cases: [string, Buffer, RegExp][] = [
    ["empty", Buffer.alloc(0), /not a PNG/],
    ["svg", svg, /not a PNG/],
    ["signature only", SIGNATURE, /not a PNG/],
    ["IDAT before IHDR", Buffer.concat([SIGNATURE, chunk("IDAT", deflateSync(Buffer.alloc(9))), ihdr(8, 1), chunk("IEND", Buffer.alloc(0))]), /not a PNG/],
    ["a short IHDR", Buffer.concat([SIGNATURE, chunk("IHDR", Buffer.alloc(12)), chunk("IEND", Buffer.alloc(0))]), /not a PNG/],
    ["truncated", png(8, 8).subarray(0, 40), /not a PNG/],
    ["no IEND", png(8, 8).subarray(0, -12), /not a PNG/],
    ["bytes after IEND", Buffer.concat([png(8, 8), Buffer.from("trailing")]), /not a PNG/],
    ["zero width", png(0, 8), /not a PNG/],
  ];
  for (const [what, buf, reason] of cases) {
    const r = checkPng(buf);
    assert.equal(r.ok, false, what);
    if (!r.ok) assert.match(r.reason, reason, what);
  }
  const bad = png(8, 8);
  bad[bad.length - 20] ^= 0xff; // inside IDAT's data: its CRC no longer matches
  const r = checkPng(bad);
  assert.equal(r.ok, false, "a chunk with a wrong CRC");
});

test("a PNG over 1024 pixels on a side, over 512 KiB or with more than 64 chunks is refused", () => {
  for (const [w, h] of [[1025, 8], [8, 1025], [4096, 4096]] as const) {
    const r = checkPng(png(w, h));
    assert.equal(r.ok, false, `${w}×${h}`);
    if (!r.ok) assert.match(r.reason, /larger than 1024×1024/, `${w}×${h}`);
  }
  const big = checkPng(png(8, 8, [chunk("tEXt", Buffer.alloc(MAX_BYTES, 0x41))]));
  assert.equal(big.ok, false);
  if (!big.ok) assert.match(big.reason, /larger than 512 KiB/);
  // IHDR, IDAT and IEND are three: 61 more chunks make 64, 62 make 65.
  const many = (n: number) => png(8, 8, Array.from({ length: n }, (_, i) => text("tEXt", `x${i}`)));
  assert.equal(checkPng(many(61)).ok, true, "64 chunks pass");
  const over = checkPng(many(62));
  assert.equal(over.ok, false, "65 chunks");
  if (!over.ok) assert.match(over.reason, /too many chunks/);
});

test("dropChunks removes exactly the named types and leaves every other chunk byte for byte, CRCs intact", () => {
  const src = png(8, 8, [text("tEXt", "/etc/passwd"), text("zTXt", "/srv/converter/media-store.ini"), text("iTXt", "/etc/hostname"), text("tEXt", "/etc/passwd")]);
  const out = dropChunks(src, ["tEXt"]);
  assert.deepEqual(chunksOf(out).map((c) => c.type), ["IHDR", "zTXt", "iTXt", "IDAT", "IEND"]);
  assert.deepEqual(checkPng(out), { ok: true, width: 8, height: 8 });
  // Each kept chunk is the source's own bytes (so its CRC is the one the source carried).
  const kept = chunksOf(src).filter((c) => c.type !== "tEXt");
  assert.deepEqual(chunksOf(out).map((c) => c.bytes.toString("hex")), kept.map((c) => c.bytes.toString("hex")));
  for (const c of chunksOf(out)) assert.equal(c.bytes.readUInt32BE(c.bytes.length - 4), crc32(c.bytes.subarray(4, c.bytes.length - 4)), c.type);
  // Nothing to drop: the same bytes.
  assert.deepEqual(dropChunks(src, []), src);
  assert.deepEqual(chunksOf(dropChunks(src, ["tEXt", "zTXt", "iTXt"])).map((c) => c.type), ["IHDR", "IDAT", "IEND"]);
});
