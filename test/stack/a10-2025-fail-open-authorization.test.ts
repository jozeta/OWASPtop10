// A10:2025 fail-open-authorization: the back office's Regional reports, `reports?region=<region>`. The guard asks the
// report policy; a region it doesn't know throws PolicyLookupError, and a repeated `region` (an array) throws a
// TypeError. Vulnerable allows on any error, Naive denies on PolicyLookupError only, Fixed denies on any error and logs
// it. Anna's own region is refused in every mode, and the admin opens every report in every mode (Review Focus 2).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { closeTraceCursors, compose, demoFences, getPage, portalBase, portalSignIn, resetA01Portal, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "fail-open-authorization";
const LESSON = "A10-2025/fail-open/authorization.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const OWN = "reports?region=south";
const UNKNOWN = "reports?region=oslo";
const TWICE = "reports?region=south&region=north";
const DENIED = "<h1>No access to Regional reports</h1>";

// P-F7: the open amounts are the seed's (vertical-admin-api's Mark paid changes Anna's invoice).
beforeEach(resetA01Portal);
afterEach(closeTraceCursors);

const anna = (mode: Mode): Promise<string> => portalSignIn(portalBase(ID, mode), "anna.berg", "midsommar-pole-7"); // secret-scan:allow
const admin = (mode: Mode): Promise<string> => portalSignIn(portalBase(ID, mode), "admin", "nordvik-admin-demo-only"); // secret-scan:allow
const open = (mode: Mode, path: string, cookie?: string): Promise<PageResult> => getPage(`${portalBase(ID, mode)}/${path}`, cookie);

function denied(r: PageResult, what: string): void {
  assert.equal(r.status, 403, what);
  assert.ok(r.text.includes(DENIED), `${what}: the refusal page`);
  assert.ok(r.text.includes("Regional reports are for Nordvik&#39;s back office."), `${what}: its text`);
  assert.ok(!r.text.includes("sofia.nyman@nordvik.example"), `${what}: no customer's address`);
}

/** The all-regions report: its heading, every region, the total and every customer's address. */
function allRegions(r: PageResult, what: string): void {
  assert.equal(r.status, 200, what);
  assert.ok(r.text.includes("<h1>Regional reports</h1>"), `${what}: the heading`);
  assert.ok(r.text.includes(`<p class="report-scope">All regions · 5 open invoices · <strong>2 897 SEK</strong></p>`), `${what}: All regions, and their open amount`);
  for (const region of ["North", "East", "South", "West"]) assert.ok(r.text.includes(`<td>${region}</td>`), `${what}: ${region}`);
  for (const who of ["erik.lund", "anna.berg", "sofia.nyman", "lars.holm"]) assert.ok(r.text.includes(`${who}@nordvik.example`), `${what}: ${who}`);
  assert.match(r.text, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:\d+">/, `${what}: frame.js origin`);
  assert.match(r.text, /<script src="\/static\/frame\.js" defer><\/script>/, `${what}: frame.js`);
}

test("the lesson's Victim links are the ones this test opens", async () => {
  const links = await demoFences(LESSON, "victim-link");
  assert.deepEqual(links, [OWN, UNKNOWN, UNKNOWN, TWICE, UNKNOWN, TWICE]);
});

test("every mode: Anna's own region is refused with the 403 page", async () => {
  for (const mode of MODES) denied(await open(mode, OWN, await anna(mode)), `${mode} south`);
});

test("vulnerable: an unknown region opens every region's report", async () => {
  allRegions(await open("vulnerable", UNKNOWN, await anna("vulnerable")), "vulnerable oslo");
});

test("naive and fixed: an unknown region is refused", async () => {
  for (const mode of ["naive", "fixed"] as const) denied(await open(mode, UNKNOWN, await anna(mode)), `${mode} oslo`);
});

test("vulnerable and naive: region twice opens every region's report; the trace says the check threw a TypeError and allowed", async () => {
  allRegions(await open("vulnerable", TWICE, await anna("vulnerable")), "vulnerable twice");
  const cookie = await anna("naive");
  const cursor = await traceCursor(ID, "portal", "naive");
  allRegions(await open("naive", TWICE, cookie), "naive twice");
  const event = await cursor.next((e) => e["mode"] === "naive" && String(e["detail"]).startsWith("policy check: "));
  assert.match(String(event["detail"]), /^policy check: region=\["south","north"\] → allowed \(threw TypeError: .*trim is not a function\)$/);
});

test("fixed: region twice is refused, and the portal's log names the error", async () => {
  const since = new Date(Date.now() - 2000).toISOString();
  const cookie = await anna("fixed");
  const cursor = await traceCursor(ID, "portal", "fixed");
  denied(await open("fixed", TWICE, cookie), "fixed twice");
  const event = await cursor.next((e) => e["mode"] === "fixed" && String(e["detail"]).startsWith("policy check: "));
  assert.match(String(event["detail"]), /→ denied \(threw TypeError: /);
  const logs = await compose("logs", "--since", since, "portal");
  assert.ok(logs.stdout.includes("reports: policy check failed (TypeError), access denied"), "the server's log line");
});

test("every mode: the admin opens every region's report, with no region and with one (Review Focus 2)", async () => {
  for (const mode of MODES) {
    const cookie = await admin(mode);
    allRegions(await open(mode, "reports", cookie), `${mode} admin, no region`);
    const south = await open(mode, OWN, cookie);
    assert.equal(south.status, 200, `${mode} admin south`);
    assert.ok(south.text.includes(`<p class="report-scope">Region: South · 2 open invoices · <strong>1 088 SEK</strong></p>`), `${mode} admin south: the heading`);
    assert.ok(!south.text.includes("<td>North</td>"), `${mode} admin south: no other region`);
    assert.ok(south.text.includes("anna.berg@nordvik.example"), `${mode} admin south: Anna`);
    assert.ok(!south.text.includes("erik.lund@nordvik.example"), `${mode} admin south: not Erik (east)`);
    for (const region of ["north", "east", "west", "all", " North "]) {
      const r = await open(mode, `reports?region=${encodeURIComponent(region)}`, cookie);
      assert.equal(r.status, 200, `${mode} admin ${region}`);
    }
    // The back office links the reports.
    const office = await open(mode, "admin", cookie);
    assert.ok(office.text.includes(`href="/v/${ID}/${mode}/reports">Regional reports</a>`), `${mode}: the back office's link`);
  }
});

test("every mode: signed out, the reports are the sign-in redirect", async () => {
  for (const mode of MODES) {
    const r = await open(mode, UNKNOWN);
    assert.equal(r.status, 303, mode);
    assert.equal(r.location, `/v/${ID}/${mode}/login`, mode);
  }
});
