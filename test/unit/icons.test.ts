import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ALL_CATEGORIES } from "../../presenter/src/catalog/labs.ts";

const ICONS = new URL("../../presenter/public/icons/", import.meta.url);
const IMG = new URL("../../presenter/public/img/", import.meta.url);

function checkSvg(name: string, svg: string): void {
  assert.match(svg, /<svg[^>]*\sviewBox="[^"]+"/, `${name}: viewBox`);
  assert.ok(!/<script/i.test(svg), `${name}: no script`);
  assert.ok(!/href\s*=\s*["']?\s*http/i.test(svg), `${name}: no external href`);
  assert.ok(!/\son[a-z]+\s*=/i.test(svg), `${name}: no event handlers`);
}

const CATEGORY_ICONS = [...Array.from({ length: 10 }, (_, i) => `a${String(i + 1).padStart(2, "0")}.svg`), "a10-2025.svg"];

for (const name of CATEGORY_ICONS) {
  test(`category icon ${name} is a safe 24-grid line icon`, () => {
    const svg = readFileSync(new URL(name, ICONS), "utf8");
    checkSvg(name, svg);
    assert.match(svg, /viewBox="0 0 24 24"/, `${name}: 24 grid`);
    assert.match(svg, /stroke="currentColor"/, `${name}: currentColor stroke`);
    assert.match(svg, /stroke-width="1.5"/, `${name}: stroke 1.5`);
    assert.match(svg, /stroke-linecap="round"/, `${name}: round caps`);
  });
}

for (const name of ["nordvik-logo.svg", "fjord-lines.svg"]) {
  test(`illustration ${name} is a safe SVG`, () => {
    checkSvg(name, readFileSync(new URL(name, IMG), "utf8"));
  });
}

test("every lab category's icon has its file and its CSS class", () => {
  const css = readFileSync(new URL("../../presenter/public/css/app.css", import.meta.url), "utf8");
  for (const c of ALL_CATEGORIES) {
    assert.ok(CATEGORY_ICONS.includes(`${c.icon}.svg`), `${c.id}: ${c.icon}.svg`);
    assert.ok(css.includes(`.icon-${c.icon} { --icon: url("/icons/${c.icon}.svg"); }`), `${c.id}: .icon-${c.icon}`);
  }
});
