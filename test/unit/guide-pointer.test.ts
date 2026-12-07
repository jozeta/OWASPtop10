import { test } from "node:test";
import assert from "node:assert/strict";
import { POINTER_GEOMETRY, POINTER_PX, STEP_ASIDE_GAP_PX, clearOf, restBeside, restInCorner } from "../../presenter/client/guide-pointer.ts";
import type { PointerGeometry, Rect } from "../../presenter/client/guide-pointer.ts";
import type { Point } from "../../presenter/client/guide-pace.ts";

const pane: Rect = { x: 100, y: 50, width: 800, height: 600 };
const g = POINTER_GEOMETRY;

/** The pointer's square when its tip is at `p`. */
const square = (p: Point, geo: PointerGeometry = g): Rect => ({ x: p.x - geo.tipX, y: p.y - geo.tipY, width: geo.size, height: geo.size });
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const within = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;

test("the defaults: a 36 px pointer whose tip is 0.4rem and 0.25rem into its box, a 10 px gap", () => {
  assert.equal(POINTER_PX, 36);
  assert.equal(STEP_ASIDE_GAP_PX, 10);
  assert.deepEqual(POINTER_GEOMETRY, { size: 36, tipX: 6.4, tipY: 4 });
});

test("restBeside: just below a field in the middle of the pane, near its left end", () => {
  const box: Rect = { x: 300, y: 200, width: 240, height: 32 };
  const p = restBeside(box, pane);
  const sq = square(p);
  assert.equal(sq.y, box.y + box.height + STEP_ASIDE_GAP_PX);
  assert.equal(p.x, box.x + 24);
  assert.ok(!overlaps(sq, box));
  assert.ok(within(sq, pane));
});

test("restBeside: a narrow box puts the tip at its middle", () => {
  const box: Rect = { x: 300, y: 200, width: 20, height: 20 };
  assert.equal(restBeside(box, pane).x, 310);
});

test("restBeside: above a field whose bottom is too close to the pane's bottom", () => {
  const bottom = pane.y + pane.height;
  const box: Rect = { x: 300, y: bottom - 32 - (POINTER_PX + STEP_ASIDE_GAP_PX) + 1, width: 240, height: 32 };
  const sq = square(restBeside(box, pane));
  assert.equal(sq.y + sq.height, box.y - STEP_ASIDE_GAP_PX);
  assert.ok(!overlaps(sq, box));
  assert.ok(within(sq, pane));
});

test("restBeside: clamped at the pane's right edge", () => {
  const box: Rect = { x: pane.x + pane.width - 30, y: 200, width: 30, height: 30 };
  const sq = square(restBeside(box, pane));
  assert.equal(sq.x + sq.width, pane.x + pane.width);
  assert.ok(within(sq, pane));
  assert.ok(!overlaps(sq, box));
});

test("restBeside: the measured geometry (the projector's larger pointer) is honoured", () => {
  const big: PointerGeometry = { size: 47.25, tipX: 8.4, tipY: 5.25 };
  const bottom = pane.y + pane.height;
  const box: Rect = { x: 300, y: bottom - 32 - 50, width: 240, height: 32 }; // room for 36, not for 47
  assert.ok(square(restBeside(box, pane), g).y > box.y, "the default pointer fits below");
  const sq = square(restBeside(box, pane, big), big);
  assert.ok(sq.y + sq.height <= box.y, "the larger pointer goes above");
  assert.ok(within(sq, pane));
});

test("restBeside: the pointer's square never overlaps the box and stays in the pane (sweep)", () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 20; i++) {
    const width = 10 + Math.round(rand() * 500);
    const height = 10 + Math.round(rand() * 120);
    const box: Rect = { x: pane.x + Math.round(rand() * (pane.width - width)), y: pane.y + Math.round(rand() * (pane.height - height)), width, height };
    for (const geo of [g, { size: 47.25, tipX: 8.4, tipY: 5.25 }]) {
      const sq = square(restBeside(box, pane, geo), geo);
      assert.ok(!overlaps(sq, box), `box ${JSON.stringify(box)}: ${JSON.stringify(sq)}`);
      assert.ok(within(sq, pane), `box ${JSON.stringify(box)}: ${JSON.stringify(sq)} leaves the pane`);
    }
  }
});

test("restInCorner: the pointer's square sits 8 px inside the box's bottom-right corner", () => {
  const box: Rect = { x: 0, y: 0, width: 600, height: 400 };
  const sq = square(restInCorner(box));
  assert.equal(sq.x + sq.width, 592);
  assert.equal(sq.y + sq.height, 392);
});

test("clearOf: null when the pointer is apart from the box, else a point clear of it", () => {
  const avoid: Rect = { x: 300, y: 200, width: 200, height: 40 };
  assert.equal(clearOf({ x: 120, y: 80 }, avoid, pane), null);
  const moved = clearOf({ x: 350, y: 210 }, avoid, pane);
  assert.ok(moved);
  assert.ok(!overlaps(square(moved), avoid));
  assert.ok(within(square(moved), pane));
});
