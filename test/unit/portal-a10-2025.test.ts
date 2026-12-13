import { test } from "node:test";
import assert from "node:assert/strict";
import { CITY_REGION, PolicyLookupError, REGIONS, REPORT_POLICY, canOpenReports } from "../../targets/portal/src/variants/fail-open-authorization/reports.ts";
import type { ReportsDecision } from "../../targets/portal/src/variants/fail-open-authorization/reports.ts";
import { mayOpenReports as vulnerable } from "../../targets/portal/src/variants/fail-open-authorization/vulnerable.ts";
import { mayOpenReports as naive } from "../../targets/portal/src/variants/fail-open-authorization/naive.ts";
import { mayOpenReports as fixed } from "../../targets/portal/src/variants/fail-open-authorization/fixed.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";

// A10:2025 fail-open-authorization: the Regional reports' policy lookup (the same in every mode) and each mode's
// answer when the lookup throws.

test("the regions, their cities and the report policy: admins only, for every region and for all", () => {
  assert.deepEqual([...REGIONS], ["north", "east", "south", "west"]);
  assert.deepEqual([...CITY_REGION], [["Lulea", "north"], ["Ostersund", "north"], ["Uppsala", "east"], ["Malmo", "south"], ["Gothenburg", "west"]]);
  assert.deepEqual([...REPORT_POLICY.keys()], ["all", "north", "east", "south", "west"]);
  for (const roles of REPORT_POLICY.values()) assert.deepEqual(roles, ["admin"]);
});

test("canOpenReports: the admin may, a customer may not, for a known region in any case and spacing", () => {
  assert.equal(canOpenReports("admin", "South "), true);
  assert.equal(canOpenReports("admin", "all"), true);
  assert.equal(canOpenReports("customer", "south"), false);
  assert.equal(canOpenReports("customer", "all"), false);
});

test("canOpenReports: a region the policy doesn't know throws PolicyLookupError, never a prototype hit (Review Focus 1)", () => {
  for (const region of ["oslo", "", "constructor", "__proto__", "toString", "hasOwnProperty", "\u0000", "x".repeat(4096)]) {
    for (const role of ["admin", "customer"]) {
      assert.throws(() => canOpenReports(role, region), (err: unknown) => err instanceof PolicyLookupError && err.name === "PolicyLookupError", `${role} ${JSON.stringify(region.slice(0, 20))}`);
    }
  }
  assert.throws(() => canOpenReports("customer", "oslo"), { message: 'no report policy for region "oslo"' });
});

test("canOpenReports: a repeated parameter (an array cast to string) throws TypeError", () => {
  assert.throws(() => canOpenReports("customer", ["south", "north"] as unknown as string), TypeError);
});

const OUTCOMES: Array<() => boolean> = [
  () => true,
  () => false,
  () => {
    throw new PolicyLookupError('no report policy for region "oslo"');
  },
  () => {
    throw new TypeError("region.trim is not a function");
  },
];
const answers = (decide: ReportsDecision): boolean[] => OUTCOMES.map((check) => decide(check));

test("each mode's answer to a check that allows, denies, throws PolicyLookupError, throws TypeError", () => {
  assert.deepEqual(answers(vulnerable), [true, false, true, true]);
  assert.deepEqual(answers(naive), [true, false, false, true]);
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args);
  try {
    assert.deepEqual(answers(fixed), [true, false, false, false]);
  } finally {
    console.error = original;
  }
  assert.deepEqual(logged, [["reports: policy check failed (PolicyLookupError), access denied"], ["reports: policy check failed (TypeError), access denied"]]);
});

test("fixed: something thrown that is not an Error is logged as `error` and denied", () => {
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(args);
  try {
    assert.equal(
      fixed(() => {
        throw "a string";
      }),
      false,
    );
  } finally {
    console.error = original;
  }
  assert.deepEqual(logged, [["reports: policy check failed (error), access denied"]]);
});

test("the variant is registered in all three modes", () => {
  assert.deepEqual(Object.keys(VARIANTS["fail-open-authorization"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});
