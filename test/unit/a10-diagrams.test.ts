import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { A10_DIAGRAMS, diagram, diagramFile } from "../../scripts/a10-diagrams.ts";

const DIR = fileURLToPath(new URL("../../presenter/public/img/diagrams/", import.meta.url));
const A10 = fileURLToPath(new URL("../../content/A10/", import.meta.url));

/** The A10 lesson ids, read from the lessons themselves. */
function a10Ids(): string[] {
  const ids: string[] = [];
  for (const group of readdirSync(A10)) {
    for (const name of readdirSync(`${A10}${group}`)) {
      if (!name.endsWith(".md")) continue;
      const m = /^id: (\S+)$/m.exec(readFileSync(`${A10}${group}/${name}`, "utf8"));
      if (m) ids.push(m[1]!);
    }
  }
  return ids.sort();
}

test("there is one diagram per A10 lesson, and every committed SVG is what the script writes", () => {
  assert.deepEqual([...A10_DIAGRAMS].sort(), a10Ids());
  const committed = readdirSync(DIR).filter((f) => f.startsWith("a10-")).sort();
  assert.deepEqual(committed, A10_DIAGRAMS.map(diagramFile).sort());
  for (const id of A10_DIAGRAMS) {
    assert.equal(readFileSync(`${DIR}${diagramFile(id)}`, "utf8"), diagram(id), `${diagramFile(id)} is stale: run npm run diagrams`);
  }
});

test("an unknown lesson has no diagram", () => {
  assert.throws(() => diagram("ssrf-nope"), /no A10 diagram/);
});

// Anything that could run, load or reach out: an <img> SVG runs none of it, but the file is also
// reachable as a document, and the rule is simple to keep.
const FORBIDDEN: [RegExp, string][] = [
  [/<script/i, "<script"],
  [/\bon[a-z]+\s*=/i, "an on…= handler"],
  [/href\s*=\s*["']\s*(?!#)/i, "an href that isn't a local #fragment"],
  [/javascript:/i, "javascript:"],
  [/data:/i, "a data: URL"],
  [/https?:\/\/(?!www\.w3\.org\/2000\/svg")/i, "an external URL"],
  [/@import/i, "@import"],
  [/url\(\s*(?!#)/i, "url() other than url(#…)"],
  [/<foreignObject/i, "<foreignObject"],
  [/<!ENTITY|<!DOCTYPE/i, "a DTD or entity"],
  [/<(image|use|iframe|embed|object|style|animate|set)\b/i, "an element that loads, styles or animates"],
];

test("every diagram file is plain drawing: no script, handlers, external references, styles or foreign content", () => {
  for (const name of readdirSync(DIR).filter((f) => f.endsWith(".svg"))) {
    const svg = readFileSync(`${DIR}${name}`, "utf8");
    for (const [re, what] of FORBIDDEN) assert.doesNotMatch(svg, re, `${name} contains ${what}`);
  }
});

test("the checks themselves catch each forbidden pattern", () => {
  const bad = [
    "<script>x</script>",
    '<rect onload="x"/>',
    '<a href="http://x">',
    '<a xlink:href="http://x">',
    '<a href="javascript:x">',
    '<path d="M0" src="data:text/html,x"/>',
    "<style>@import 'x';</style>",
    '<rect fill="url(http://x)"/>',
    "<foreignObject/>",
    "<image/>",
  ];
  for (const s of bad) assert.ok(FORBIDDEN.some(([re]) => re.test(s)), s);
  assert.ok(!FORBIDDEN.some(([re]) => re.test('<svg xmlns="http://www.w3.org/2000/svg"><path marker-end="url(#arrow)"/></svg>')));
});

test("each diagram is an accessible image, light on its own card, with its lesson's path in the accent and text of at least 17 units", () => {
  for (const id of A10_DIAGRAMS) {
    const svg = diagram(id);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 560 \d+" role="img" aria-labelledby="t">\n<title id="t">[^<]{20,}<\/title>/, id);
    assert.match(svg, /<rect class="card" width="560" height="\d+" fill="#ffffff"/, id);
    assert.match(svg, /data-path="true"/, id);
    for (const m of svg.matchAll(/font-size="(\d+)"/g)) assert.ok(Number(m[1]) >= 17, `${id}: font-size ${m[1]}`);
  }
});

test("each lesson's path ends where the lesson's attack ends", () => {
  const ends: Record<string, string[]> = {
    "ssrf-link-preview": ["ops"],
    "ssrf-cloud-metadata": ["metadata"],
    "ssrf-port-scan": ["worker", "ops", "redis"],
    "ssrf-blind-callback": ["attacker"],
    "ssrf-ip-encoding": ["status"],
    "ssrf-redirect": ["partner", "metadata"],
    "ssrf-file-read": ["files"],
    "ssrf-gopher-redis": ["redis"],
  };
  for (const id of A10_DIAGRAMS) {
    const hot = [...diagram(id).matchAll(/<g data-node="([^"]+)" data-hot="true"/g)].map((m) => m[1]);
    assert.deepEqual(hot.sort(), ends[id]!.sort(), id);
  }
  assert.match(diagram("ssrf-redirect"), />302</);
  assert.match(diagram("ssrf-port-scan"), /10\.69\.0\.21:6379/);
});

test("ssrf-redirect's two hops are numbered in order: 1 to Fjallgear, 2 to the metadata service", () => {
  const svg = diagram("ssrf-redirect");
  const steps = [...svg.matchAll(/<g data-step="(\d)" data-route="([a-z-]+)">/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(steps, [["1", "internet-partner"], ["2", "imds-metadata"]]);
  assert.match(svg, /<g data-step="1"[^>]*>\n<circle [^>]*\/>\n<text [^>]*>1<\/text>\n<\/g>/);
  assert.match(svg, />1 Fjallgear answers 302 → 2 the metadata service</);
  for (const id of A10_DIAGRAMS) if (id !== "ssrf-redirect") assert.doesNotMatch(diagram(id), /data-step=/, id);
});

test("the routes that are not the lesson's path are drawn in the darker grey", () => {
  const svg = diagram("ssrf-link-preview");
  assert.match(svg, /<polyline [^>]*stroke="#7b8794" stroke-width="2" marker-end="url\(#arrow\)"/);
  assert.doesNotMatch(svg, /#9aa5b1/);
});

test("the addresses are the stack's: docker-compose.yml names each one the diagrams draw", () => {
  const compose = readFileSync(fileURLToPath(new URL("../../docker-compose.yml", import.meta.url)), "utf8");
  for (const ip of ["10.68.0.12", "10.69.0.10", "10.69.0.20", "10.69.0.21", "169.254.169.254", "198.51.100.80", "198.51.100.20"]) {
    assert.ok(compose.includes(ip), ip);
    assert.ok(diagram("ssrf-link-preview").includes(ip), ip);
  }
  for (const alias of ["admin.nordvik.internal", "cache.nordvik.internal"]) assert.ok(compose.includes(alias), alias);
});
