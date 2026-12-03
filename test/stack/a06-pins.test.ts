// The A06 runtime sweep (R16): every running mode reports the component version the lesson pins, and vulncheck flags
// Vulnerable and Naive but never Fixed. The files' own pins are test/unit/a06-pins.test.ts.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { compose, inAttacker, requireService } from "./helpers.ts";
import { IMAGEMAGICK_VERSIONS, JQUERY_VERSIONS, LODASH_VERSIONS, SHELLSHOCK_CGI, SHELLSHOCK_VERSIONS } from "./a06-payloads.ts";

before(() => requireService("converter"));
const MODES = ["vulnerable", "naive", "fixed"] as const;
const CONVERTER = "http://10.68.0.17:4100";
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const vulncheck = async (url: string) => {
  const r = await inAttacker([`/opt/tools/vulncheck.py ${url}`], 10_000);
  assert.equal(r.code, 0, `${url}: ${r.stderr}`);
  return r.stdout;
};

test("each mode reports the component version the lesson pins, and vulncheck flags Vulnerable and Naive, not Fixed", async () => {
  for (const mode of MODES) {
    const checks: [string, string, RegExp][] = [
      ["lodash", `http://10.68.0.12:3000/v/lodash-pollution/${mode}/third-party-notices.txt`, new RegExp(`^lodash ${esc(LODASH_VERSIONS[mode])} {2}\\(page\\)$`, "m")],
      ["jquery", `http://10.68.0.11:3000/v/jquery-xss/${mode}/products/wool-blanket`, new RegExp(`^jquery ${esc(JQUERY_VERSIONS[mode])} `, "m")],
      ["bash", SHELLSHOCK_CGI(mode), new RegExp(`^bash ${esc(SHELLSHOCK_VERSIONS[mode])}`, "m")],
      ["imagemagick", `http://10.68.0.12:3000/v/imagemagick-file-read/${mode}/third-party-notices.txt`, new RegExp(`^imagemagick ${esc(IMAGEMAGICK_VERSIONS[mode])} `, "m")],
    ];
    for (const [name, url, rx] of checks) {
      const out = await vulncheck(url);
      assert.match(out, rx, `${name} ${mode}: ${out}`);
      assert.equal(/CVE-\d+-\d+/.test(out), mode !== "fixed", `${name} ${mode}: ${out}`);
    }
  }
});

test("the lodash children load the pinned lodash, and the converter's /version names each mode's ImageMagick", async () => {
  for (const mode of MODES) {
    const r = await compose("exec", "-T", "portal", "node", "-e", `console.log(require('/opt/lodash/${mode}/node_modules/lodash/package.json').version)`);
    assert.equal(r.stdout.trim(), LODASH_VERSIONS[mode], `${mode}: ${r.stderr}`);
    const v = await inAttacker([`curl -s ${CONVERTER}/version/${mode}`], 10_000);
    assert.equal(v.stdout.trim(), `ImageMagick ${IMAGEMAGICK_VERSIONS[mode]}`, mode);
  }
});
