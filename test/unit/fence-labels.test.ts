import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COMMAND_TARGETS } from "../../presenter/src/content/parse.ts";

const css = readFileSync(new URL("../../presenter/public/css/app.css", import.meta.url), "utf8");

test("every kind of lesson fence has its own caption, never the generic \"Command\"", () => {
  for (const kind of COMMAND_TARGETS) {
    const rule = new RegExp(`figure\\.cmd\\[data-where="${kind}"\\]::before\\s*\\{[^}]*content:\\s*"([^"]+)"`).exec(css);
    assert.ok(rule, `${kind}: a figure.cmd[data-where="${kind}"]::before caption`);
    assert.notEqual(rule[1], "Command", kind);
  }
});
