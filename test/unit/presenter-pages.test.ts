import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import { ALL_CATEGORIES as CATEGORIES } from "../../presenter/src/catalog/labs.ts";
import { victimUrl } from "../../presenter/shared/urls.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { APP_NAME, LABS } from "../../presenter/src/catalog/labs.ts";
import { homeView } from "../../presenter/src/views/home.ts";
import { listen, makeDeps, VARS } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

let targets: string;
let deps: Deps;
let srv: Running;
let down: Running;

before(async () => {
  targets = await mkdtemp(join(tmpdir(), "targets-"));
  const dir = join(targets, "shop/src/variants/sqli-auth-bypass");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "vulnerable.ts"), "const q = 'a' + <input>;\n");
  await writeFile(join(dir, "fixed.ts"), "const q = '?';\n");
  deps = await makeDeps({ targetsDir: targets });
  srv = await listen(createPublicApp(deps));
  down = await listen(createPublicApp({ ...deps, health: async () => ({ shop: false }) }));
});

after(async () => {
  await srv.close();
  await down.close();
  await rm(targets, { recursive: true, force: true });
});

const get = async (base: string, path: string) => {
  const r = await fetch(base + path);
  return { status: r.status, body: await r.text() };
};

test("home lists all ten categories, A03 live, the rest coming soon", async () => {
  const { status, body } = await get(srv.base, "/");
  assert.equal(status, 200);
  for (const c of CATEGORIES) assert.ok(body.includes(c.name), c.name);
  assert.match(body, /<a [^>]*href="\/c\/A03"/);
  assert.match(body, /1 variant\b/);
  assert.equal(body.match(/Coming soon/g)?.length, 9);
  assert.ok(body.includes(CATEGORIES[0]!.infoUrl));
  assert.ok(body.includes(`v${deps.config.version}`));
  assert.ok(!body.includes("Intentionally vulnerable"), "no warning banner on top");
  assert.ok(body.includes("/vendor/lada-glass/2.5.0/lada-glass.css"));
  assert.match(body, /<script type="module" src="\/js\/presenter\/client\/main.js">/);
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(body), "no inline scripts");
  assert.ok(!/ style=/.test(body), "no inline styles");
});

test("the app is The Broken Lab: brand, page titles and footer; the OWASP Top 10 lab is one section of the home page", async () => {
  const { body } = await get(srv.base, "/");
  assert.match(body, /<span class="brand-name">The Broken Lab<\/span>/);
  assert.doesNotMatch(body, /brand-sub/);
  assert.match(body, /<title>Labs · The Broken Lab<\/title>/);
  assert.match(body, new RegExp(`<footer class="site-footer"><span>The Broken Lab · v${deps.config.version.replace(/\./g, "\\.")}</span>`));
  assert.doesNotMatch(body, /OWASP Top 10 \(2021\) lab|OWASP Top 10 lab ·/);
  // One section per lab: its heading and edition above its own list of categories.
  const section = /<section class="lab" id="lab-owasp-top10-2021" aria-labelledby="lab-owasp-top10-2021-title">([\s\S]*?)<\/section>/.exec(body);
  assert.ok(section, "the OWASP lab's section");
  assert.match(section[1]!, /<h2 class="lab-title" id="lab-owasp-top10-2021-title">OWASP Top 10 lab<\/h2>/);
  assert.match(section[1]!, /<p class="lab-edition">2021 edition<\/p>/);
  assert.ok(section[1]!.indexOf("lab-title") < section[1]!.indexOf('<ol class="cats"'), "the heading is above its grid");
  assert.equal(section[1]!.match(/<li class="cat /g)?.length, 10);
  // Cards are now under the lab's h2.
  assert.match(section[1]!, /<h3 class="cat-name">/);
  // The more-labs slot comes after the grid, as an empty state, not a card.
  assert.match(body, /<\/section>\s*<div class="lg-state lg-state-empty more-labs"[^>]*><p class="lg-state-text">More labs are on the way\.<\/p><\/div>/);
  const about = await get(srv.base, "/about");
  assert.match(about.body, /The Broken Lab/);
  assert.match(about.body, /OWASP Top 10 \(2021\)/);
});

test("the labs registry: one lab now, its categories are the ten of the OWASP Top 10 (2021), and the home page renders a section per lab", async () => {
  assert.equal(APP_NAME, "The Broken Lab");
  assert.deepEqual(LABS.map((l) => l.id), ["owasp-top10-2021"]);
  assert.deepEqual(LABS[0]!.categories, CATEGORIES);
  const next = { id: "next-lab", title: "Next lab", edition: "2027 edition", summary: "Later.", infoLinkLabel: "Read more", categories: [{ id: "N01", name: "Next one", summary: "S.", infoUrl: "https://example.org/n01", icon: "a01" }] };
  const catalog = await loadCatalog(deps.config.contentDir, VARS, [...LABS, next]);
  const two = homeView(catalog, [...LABS, next]).__html;
  assert.equal(two.match(/<section class="lab"/g)?.length, 2);
  // Each lab shows its own categories, with its own link label.
  const nextSection = /<section class="lab" id="lab-next-lab"[\s\S]*?<\/section>/.exec(two)![0];
  assert.match(nextSection, /Next one/);
  assert.match(nextSection, /aria-label="Read more: N01 Next one">Read more<\/a>/);
  assert.doesNotMatch(nextSection, /Broken Access Control/);
  assert.doesNotMatch(two, /more-labs/, "no slot once a second lab exists");
});

test("category page lists its variants; coming-soon categories still render", async () => {
  const a = await get(srv.base, "/c/A03");
  assert.equal(a.status, 200);
  assert.ok(a.body.includes("/v/sqli-auth-bypass"));
  assert.ok(a.body.includes("Logging in without a password"));
  const b = await get(srv.base, "/c/A01");
  assert.equal(b.status, 200);
  assert.ok(b.body.includes("Coming soon"));
  assert.equal((await get(srv.base, "/c/A99")).status, 404);
});

test("variant page shows the victim iframe, the mode switch and command figures", async () => {
  const { status, body } = await get(srv.base, "/v/sqli-auth-bypass?step=2");
  assert.equal(status, 200);
  const v = deps.catalog.find((c) => c.id === "A03")!.variants[0]!;
  const src = victimUrl(deps.config.origins.shop, "sqli-auth-bypass", "vulnerable", v.meta.entry);
  assert.match(body, /<iframe [^>]*data-victim/);
  assert.ok(body.includes(`src="${src}"`));
  assert.ok(body.includes('data-variant="sqli-auth-bypass"'));
  assert.ok(body.includes(`data-entry="${v.meta.entry}"`));
  assert.ok(body.includes(`data-origin="${deps.config.origins.shop}"`));
  assert.ok(body.includes("data-deck"));
  assert.equal(body.match(/data-step=/g)?.length, 5);
  assert.match(body, /data-switch/);
  for (const m of ["vulnerable", "naive", "fixed"]) assert.ok(body.includes(`data-mode="${m}"`), m);
  assert.match(body, /<figure class="cmd" data-where="victim"[ >]/);
  assert.match(body, /<figure class="cmd" data-where="attacker-terminal"[ >]/);
  assert.match(body, /data-trace[^>]*data-variant="sqli-auth-bypass"/);
  assert.match(body, /data-reset/);
});

test("a Demo step with victim fences renders Open in Victim and Run, with no inline script", async () => {
  const victimDeps = await makeDeps({ catalog: await loadCatalog(new URL("../fixtures/content-victim", import.meta.url).pathname, VARS) });
  const app = await listen(createPublicApp(victimDeps));
  try {
    const { status, body } = await get(app.base, "/v/xss-bot?step=2&mode=naive");
    assert.equal(status, 200);
    assert.match(body, /<button type="button" data-open-victim aria-label="Open link in the Victim pane">Open in Victim<\/button>/);
    assert.equal(body.match(/<button type="button" data-run-victim data-index="\d"/g)?.length, 2);
    assert.match(body, /data-run-victim data-index="0" aria-label="Have the victim do this, 1 of 2: The shop&#39;s admin opens the support inbox">Run<\/button>/);
    assert.match(body, /data-run-victim data-index="1"/);
    assert.match(body, /<p data-run-status role="status" aria-live="polite"><\/p>/);
    assert.match(body, /class="victim-panel" data-current-mode="naive"/);
    assert.ok(!/<script(?![^>]*\bsrc=)/.test(body), "no inline scripts");
    assert.ok(!/ style=/.test(body), "no inline styles");
    assert.ok(!/ on[a-z]+=/.test(body), "no inline event handlers");
  } finally {
    await app.close();
  }
});

test("the Demo step carries the stage: one hidden item per fence, in order, with kind, figure and mode", async () => {
  const { body } = await get(srv.base, "/v/sqli-auth-bypass?step=2");
  const items = [...body.matchAll(/<li data-guide-step data-n="(\d+)" data-where="([^"]+)" data-figure="(\d+)" data-mode="([a-z]+)"/g)].map((m) => m.slice(1));
  assert.deepEqual(items, [
    ["1", "victim", "0", "vulnerable"],
    ["2", "attacker-terminal", "1", "vulnerable"],
  ]);
  assert.match(body, /<button type="button" class="btn guide-start" data-guide-start aria-controls="guide" aria-expanded="false" aria-keyshortcuts="G" data-keyshortcuts="G" title="Guided presentation \(G\)">Guided presentation<\/button>/);
  assert.match(body, /<div class="stage" id="guide" data-guide data-stage-view="victim" data-theme="dark" role="region" aria-labelledby="stage-title" hidden>/);
  assert.match(body, /<div class="stage-intro" data-guide-intro><p class="stage-kicker">Guided presentation<\/p><h2 class="stage-title" id="stage-title">Logging in without a password<\/h2><p class="stage-lead">2 steps\. Press → to start\.<\/p><\/div>/);
  assert.match(body, /<div class="stage-view" data-stage-box><\/div>/);
  // The bot's status sits outside the card, so it can lie over the live view (the card's stacking context is below it).
  assert.match(body, /<\/div>\n<p class="stage-bot" data-stage-bot role="status" hidden><\/p>\n<nav class="stage-bar" aria-label="Guided presentation">/);
  assert.match(body, /<p class="stage-count" data-guide-count>Step 0 \/ 2<\/p>/);
  const pills = [...body.matchAll(/<li class="stage-pill" data-stage-pill="([a-z]+)"( aria-current="step")?><span class="stage-pill-n">(\d)<\/span> <span class="stage-pill-name">([^<]+)<\/span><\/li>/g)].map((m) => [m[1], m[2] !== undefined, m[3], m[4]]);
  assert.deepEqual(pills, [["vulnerable", true, "1", "Vulnerable"], ["naive", false, "2", "Naive fix"], ["fixed", false, "3", "Fixed"]]);
  assert.match(body, /<button type="button" class="stage-menu-button" data-stage-menu aria-expanded="false" aria-controls="stage-menu">More<\/button>\s*<div class="stage-menu" id="stage-menu" hidden>/);
  assert.match(body, /<button type="button" class="stage-menu-item" data-guide-replay aria-keyshortcuts="Shift\+R" data-keyshortcuts="Shift\+R">Reset and replay to here<\/button><button type="button" class="stage-menu-item" data-guide-exit>Exit<\/button>/);
  assert.match(body, /<button type="button" class="stage-round stage-back" data-guide-back aria-label="Back"><svg class="lg-icon stage-arrow"[^>]*aria-hidden="true"/);
  assert.match(body, /<button type="button" class="stage-round stage-next" data-guide-next aria-label="Next"><svg class="lg-icon stage-arrow"[^>]*aria-hidden="true"/);
  assert.match(body, /<p class="lg-sr-only" data-guide-live aria-live="polite"><\/p>/);
  assert.match(body, /<div class="guide-pointer" data-guide-pointer aria-hidden="true" hidden><\/div>/);
  // The title and the why are escaped text; the whole caption stays for the live region.
  assert.match(body, /data-caption="&lt;b&gt;bold&lt;\/b&gt; &amp; co"/);
  assert.match(body, /<p class="stage-kicker guide-perspective"><\/p><h3 class="guide-caption">&lt;b&gt;bold&lt;\/b&gt; &amp; co<\/h3><p class="guide-lead">Log in as the admin without knowing the password\.<\/p>/);
  // The why sits under the status line: escaped text, inline code as <code>; a step without one has none.
  assert.match(body, /<div class="guide-slot" data-guide-slot><\/div><p class="guide-state" data-guide-state><\/p><p class="guide-why">The quote closes the &lt;i&gt;name&lt;\/i&gt; and <code>--<\/code> comments out the rest\.<\/p><\/li>/);
  assert.match(body, /data-where="attacker-terminal"[^>]*hidden>.*?<p class="guide-state" data-guide-state><\/p><\/li>/);
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(body), "no inline scripts");
  // The stage sits after the deck, before the Victim panel it lays over the card.
  assert.ok(body.indexOf("data-deck") < body.indexOf('id="guide"'));
  assert.ok(body.indexOf('id="guide"') < body.indexOf('<div class="victim-panel"'));
  // The live region is outside the stage it hides, so the outcome is still announced around Exit.
  const stage = body.slice(body.indexOf('<div class="stage"'), body.indexOf("data-guide-live"));
  assert.ok(stage.includes("stage-bar"));
});

test("the Demo's deck names the payload figure C copies (the first victim fence by default)", async () => {
  assert.match((await get(srv.base, "/v/sqli-auth-bypass?step=2")).body, /<article class="deck" data-deck data-copy-figure="0">/);
  assert.match((await get(srv.base, "/v/sqli-auth-bypass?step=1")).body, /<article class="deck" data-deck>/);
});

test("other steps carry no guide", async () => {
  for (const step of [1, 3, 4, 5]) {
    const { body } = await get(srv.base, `/v/sqli-auth-bypass?step=${step}`);
    assert.doesNotMatch(body, /data-guide/, `step ${step}`);
    // G on this step goes to the Demo, which has a stage.
    assert.match(body, /<a data-step="2" href="[^"]*" data-has-stage>/, `step ${step}`);
  }
});

test("About lists the guide's keys", async () => {
  const { body } = await get(srv.base, "/about");
  assert.match(body, /Guided presentation: previous or next step/);
  assert.match(body, /Esc<\/kbd><\/dt><dd>Close the guided presentation/);
});

test("step 2 shows the Attacker pane: a titled terminal iframe on the terminal origin", async () => {
  const { body } = await get(srv.base, "/v/sqli-auth-bypass?step=2");
  assert.match(body, /<iframe [^>]*data-terminal[^>]*data-src="http:\/\/127\.0\.0\.1:8090\/"/);
  assert.match(body, /<iframe [^>]*data-terminal[^>]*title="Attacker terminal/);
  assert.match(body, /<h2 class="pane-title" id="attacker-title">Attacker/);
  assert.doesNotMatch((await get(srv.base, "/v/sqli-auth-bypass?step=1")).body, /data-terminal/);
});

test("mode=fixed points the iframe at /fixed/", async () => {
  const { body } = await get(srv.base, "/v/sqli-auth-bypass?step=2&mode=fixed");
  assert.match(body, /<iframe [^>]*src="[^"]*\/fixed\//);
});

test("bad mode, step, variant and path give 404", async () => {
  for (const p of ["/v/sqli-auth-bypass?mode=bogus", "/v/sqli-auth-bypass?step=9", "/v/sqli-auth-bypass?step=x", "/v/nope", "/nope"]) {
    const r = await get(srv.base, p);
    assert.equal(r.status, 404, p);
    assert.ok(r.body.includes("Not found"));
  }
});

test("step 4 renders the vulnerable-to-fixed diff with add/del classes", async () => {
  const { body } = await get(srv.base, "/v/sqli-auth-bypass?step=4");
  assert.match(body, /<span class="diff-line del">const q = &#39;a&#39; \+ &lt;input&gt;;<\/span>/);
  assert.match(body, /<span class="diff-line add">const q = &#39;\?&#39;;<\/span>/);
  // Each line is a block-level span inside <pre>: a newline between them would add a blank line.
  assert.doesNotMatch(body, /<\/span>\s+<span class="diff-line/);
});

test("step 4 degrades when the source is missing", async () => {
  const other = await listen(createPublicApp(await makeDeps({ targetsDir: join(targets, "nowhere") })));
  try {
    const r = await get(other.base, "/v/sqli-auth-bypass?step=4");
    assert.equal(r.status, 200);
    assert.ok(r.body.includes("source isn't available"));
  } finally {
    await other.close();
  }
});

test("renders the not-running state", async () => {
  const { status, body } = await get(down.base, "/v/sqli-auth-bypass?step=2");
  assert.equal(status, 200);
  assert.doesNotMatch(body, /<iframe [^>]*data-victim/);
  assert.ok(body.includes("The shop isn't running"));
  assert.match(body, /<figure class="cmd"[^>]*>.*docker compose up -d shop/s);
});

test("about, healthz and status", async () => {
  const about = await get(srv.base, "/about");
  assert.equal(about.status, 200);
  assert.ok(about.body.includes(`v${deps.config.version}`));
  assert.deepEqual(JSON.parse((await get(srv.base, "/healthz")).body), { ok: true });
  assert.deepEqual(JSON.parse((await get(srv.base, "/api/status")).body), { shop: true, portal: true, intranet: true });
});
