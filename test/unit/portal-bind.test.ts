import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBind } from "../../targets/portal/src/bind.ts";

test("PORTAL_BIND lists specific addresses", () => {
  assert.deepEqual(parseBind("10.68.0.12,127.0.0.1"), ["10.68.0.12", "127.0.0.1"]);
  assert.deepEqual(parseBind(" 10.68.0.12 , ::1 "), ["10.68.0.12", "::1"]);
});

test("PORTAL_BIND refuses unset, empty, wildcard and unparsable values", () => {
  for (const bad of [undefined, "", "   ", "10.68.0.12,", ",10.68.0.12", "10.68.0.12,,127.0.0.1", "0.0.0.0", "::", "0.0.0.0,127.0.0.1", "[::]", "0:0:0:0:0:0:0:0", "localhost", "999.1.1.1", "10.68.0.12:3000", "::0.0.0.0", "::ffff:0.0.0.0", "::ffff:0:0", "0::0", "127.0.0.1,127.0.0.1"]) {
    assert.throws(() => parseBind(bad), /PORTAL_BIND/, JSON.stringify(bad));
  }
});
