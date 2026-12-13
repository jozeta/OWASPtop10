import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicApp } from "../../presenter/src/app.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import type { VictimRun } from "../../packages/trace/src/victim.ts";
import { followMode } from "../../presenter/shared/attacker-web.ts";
import { hostOf, victimLinkUrl } from "../../presenter/client/victim-link.ts";
import { FIXTURE_LABS, listen, makeDeps, VARS } from "../helpers/presenter.ts";

// CR6: a victim-link or victim-bot fence that names an attacker page (the open-redirect lesson's
// `next`) opens the page of the mode the presenter is in, whichever mode's part of the lesson it is in.

const HOST = "127.0.0.1:8091";
const PORTAL = "http://127.0.0.1:8082";

test("followMode switches the attacker page after the collector's host to the current mode", () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    assert.equal(followMode(`login?next=http://${HOST}/phish/portal/vulnerable`, HOST, mode), `login?next=http://${HOST}/phish/portal/${mode}`);
    assert.equal(followMode(`login?next=/%5C${HOST}/phish/portal/naive`, HOST, mode), `login?next=/%5C${HOST}/phish/portal/${mode}`);
    assert.equal(followMode(`erik-opens-attacker-page csrf/refund`, HOST, mode), "erik-opens-attacker-page csrf/refund");
  }
});

test("followMode leaves everything else alone", () => {
  for (const text of [
    "login?next=invoices",
    "login?next=http://evil.example/phish/portal/vulnerable", // not the collector
    `login?next=http://${HOST}/phish/portal/vulnerablex`, // not a mode
    `login?next=http://${HOST}/loot/x/vulnerable`, // not an attacker page
    `login?next=http://${HOST}/loot/oobx/vulnerable`, // not a listed page of the loot kind
    `login?next=http://${HOST}:1/phish/portal/vulnerable`,
    `search?q=${HOST}`,
  ]) {
    assert.equal(followMode(text, HOST, "fixed"), text, text);
  }
  // No collector host, or a mode that isn't one, changes nothing.
  const link = `login?next=http://${HOST}/phish/portal/vulnerable`;
  for (const [host, mode] of [["", "fixed"], [HOST, ""], [HOST, "Fixed"], [HOST, "fixed/x"]]) assert.equal(followMode(link, host!, mode!), link, `${host} ${mode}`);
});

test("Open in Victim's link names the current mode's look-alike", () => {
  assert.equal(hostOf("http://127.0.0.1:8091"), HOST);
  assert.equal(hostOf(undefined), "");
  assert.equal(hostOf("not a url"), "");
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const text = followMode(`login?next=http://${HOST}/phish/portal/vulnerable`, hostOf("http://127.0.0.1:8091"), mode);
    assert.equal(victimLinkUrl(text, PORTAL, "open-redirect", mode), `${PORTAL}/v/open-redirect/${mode}/login?next=http://${HOST}/phish/portal/${mode}`);
  }
});

test("Run sends the bot to the current mode's look-alike", async () => {
  const runs: VictimRun[] = [];
  const deps = await makeDeps({
    catalog: await loadCatalog(new URL("../fixtures/content-victim-portal", import.meta.url).pathname, VARS, FIXTURE_LABS),
    runVictim: async (run) => {
      runs.push(run);
      return { ok: true, log: [] };
    },
  });
  const pub = await listen(createPublicApp(deps));
  try {
    for (const [index, mode, path] of [
      [0, "fixed", `login?next=http://${HOST}/phish/portal/fixed`],
      [0, "vulnerable", `login?next=http://${HOST}/phish/portal/vulnerable`],
      [1, "fixed", `login?next=/%5C${HOST}/phish/portal/fixed`],
      [1, "naive", `login?next=/%5C${HOST}/phish/portal/naive`],
    ] as const) {
      runs.length = 0;
      const r = await fetch(`${pub.base}/api/victim/run`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: deps.config.presenterOrigin },
        body: JSON.stringify({ variant: "phish-bot", mode, step: 2, index }),
      });
      assert.equal(r.status, 200, await r.text());
      assert.deepEqual(runs, [{ action: "erik-follows-portal-link", path, variant: "phish-bot", mode }]);
    }
  } finally {
    await pub.close();
  }
});
