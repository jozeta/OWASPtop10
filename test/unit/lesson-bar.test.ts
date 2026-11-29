import { test } from "node:test";
import assert from "node:assert/strict";
import { BAR_MEDIA, barLayout } from "../../presenter/client/lesson-bar.ts";

test("the bar layout applies only in projector mode, on a wide window, on a lesson page", () => {
  assert.equal(barLayout({ projector: true, wide: true, lesson: true, panel: true }), "split");
  assert.equal(barLayout({ projector: true, wide: true, lesson: true, panel: false }), "single");
  assert.equal(barLayout({ projector: false, wide: true, lesson: true, panel: true }), null);
  assert.equal(barLayout({ projector: true, wide: false, lesson: true, panel: true }), null);
  assert.equal(barLayout({ projector: true, wide: true, lesson: false, panel: false }), null);
});

test("the breakpoint is the one the side-by-side lesson layout uses", () => {
  assert.equal(BAR_MEDIA, "(min-width: 900px)");
});
