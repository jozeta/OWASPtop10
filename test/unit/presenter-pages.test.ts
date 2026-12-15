import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import { OWASP_TOP10_2021_CATEGORIES as CATEGORIES } from "../../presenter/src/catalog/owasp-top10-2021.ts";
import { victimUrl } from "../../presenter/shared/urls.ts";
import { listingsOf, loadCatalog } from "../../presenter/src/content/load.ts";
import { APP_NAME, LABS, LAB_2025, LAB_API_2023, LAB_CICD, LAB_LLM_2025 } from "../../presenter/src/catalog/labs.ts";
import { homeView } from "../../presenter/src/views/home.ts";
import { agendaView, lessonIndex } from "../../presenter/src/views/agenda.ts";
import { FIXTURE_LABS, listen, makeDeps, VARS } from "../helpers/presenter.ts";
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
  // A fixture catalog has no 2025 entries, so only the labs with entries render; the more-labs note is gone.
  assert.equal(body.match(/<section class="lab"/g)?.length, 1);
  assert.doesNotMatch(body, /more-labs|More labs are on the way/);
  const about = await get(srv.base, "/about");
  assert.match(about.body, /The Broken Lab/);
  assert.match(about.body, /OWASP Top 10 \(2021\)/);
  assert.match(about.body, /OWASP Top 10:2025 lab/);
  assert.match(about.body, /It has five labs\./);
  assert.match(about.body, /The OWASP Top 10 CI\/CD Security Risks lab attacks Nordvik's own git server and build pipeline, with four lessons of its own, and lists the supply-chain lessons of the other labs under their CI\/CD risk\./);
  assert.match(about.body, /OWASP Top 10 for LLM Applications lab/);
  assert.match(about.body, /OWASP Top 10 CI\/CD Security Risks lab/);
  assert.match(about.body, /OWASP API Security Top 10 lab/);
  assert.doesNotMatch(about.body, /More labs will follow|Its first lab/);
});

test("the labs registry: the 2021 lab, the 2025 lab, the API Security lab, the LLM lab, then the CI/CD lab, and the home page renders a section per lab", async () => {
  assert.equal(APP_NAME, "The Broken Lab");
  assert.deepEqual(LABS.map((l) => l.id), ["owasp-top10-2021", LAB_2025, LAB_API_2023, LAB_LLM_2025, LAB_CICD]);
  assert.deepEqual(LABS[0]!.categories, CATEGORIES);
  const next = { id: "next-lab", title: "Next lab", edition: "2027 edition", year: "2027", summary: "Later.", infoLinkLabel: "Read more", listedAs: "next lab", groupingLabel: "Next", categories: [{ id: "N01", name: "Next one", summary: "S.", infoUrl: "https://example.org/n01", icon: "a01" }] };
  const catalog = await loadCatalog(deps.config.contentDir, VARS, [...FIXTURE_LABS, next]);
  const two = homeView(catalog, [...FIXTURE_LABS, next]).__html;
  assert.equal(two.match(/<section class="lab"/g)?.length, 2);
  // Each lab shows its own categories, with its own link label.
  const nextSection = /<section class="lab" id="lab-next-lab"[\s\S]*?<\/section>/.exec(two)![0];
  assert.match(nextSection, /Next one/);
  assert.match(nextSection, /aria-label="Read more: N01 Next one">Read more<\/a>/);
  assert.doesNotMatch(nextSection, /Broken Access Control/);
  assert.doesNotMatch(two, /more-labs/, "no slot");
  // A lab with no entries in the catalog renders no section.
  assert.equal(homeView(catalog, LABS).__html.match(/<section class="lab"/g)?.length, 1);
});

test("over the real content: the 2025 lab's section, its category pages, and a lesson keeping its 2021 home", async () => {
  const real = await loadCatalog(new URL("../../content", import.meta.url).pathname, VARS);
  const app = await listen(createPublicApp({ ...deps, catalog: real }));
  try {
    const home = await get(app.base, "/");
    assert.equal(home.status, 200);
    assert.equal(home.body.match(/<section class="lab"/g)?.length, 5);
    const sections = [...home.body.matchAll(/<section class="lab" id="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(sections, ["lab-owasp-top10-2021", "lab-owasp-top10-2025", "lab-owasp-api-top10-2023", "lab-owasp-llm-top10-2025", "lab-owasp-cicd-top10"]);
    const s2025 = /<section class="lab" id="lab-owasp-top10-2025"[\s\S]*?<\/section>/.exec(home.body)![0];
    assert.match(s2025, /<h2 class="lab-title" id="lab-owasp-top10-2025-title">OWASP Top 10:2025 lab<\/h2>/);
    assert.match(s2025, /<p class="lab-edition">2025 edition<\/p>/);
    assert.equal(s2025.match(/<li class="cat /g)?.length, 10);
    const a01 = /<li class="cat cat-live">\s*<span[^>]*><\/span><span class="cat-id">A01:2025<\/span>[\s\S]*?<\/li>/.exec(s2025);
    assert.ok(a01, "the A01:2025 card");
    assert.match(a01[0], /<a class="cat-link" href="\/c\/A01-2025">Broken Access Control<\/a>/);
    assert.match(a01[0], /21 variants/);
    assert.match(s2025, /Security Logging &amp; Alerting Failures/);
    assert.doesNotMatch(home.body, /More labs are on the way/);

    // The API Security lab: ten cards; a category with lessons counts them, one without is Coming soon.
    const sApi = /<section class="lab" id="lab-owasp-api-top10-2023"[\s\S]*?<\/section>/.exec(home.body)![0];
    assert.match(sApi, /<h2 class="lab-title" id="lab-owasp-api-top10-2023-title">OWASP API Security Top 10 lab<\/h2>/);
    assert.match(sApi, /<p class="lab-edition">2023 edition<\/p>/);
    assert.equal(sApi.match(/<li class="cat /g)?.length, 10);
    const card = (label: string) => new RegExp(`<li class="cat [^"]*">\\s*<span[^>]*></span><span class="cat-id">${label}</span>[\\s\\S]*?</li>`).exec(sApi)![0];
    assert.match(card("API1:2023"), /<a class="cat-link" href="\/c\/API1-2023">Broken Object Level Authorization<\/a>/);
    assert.match(card("API1:2023"), /2 variants/);
    for (const e of real.filter((c) => c.labId === LAB_API_2023)) {
      if (e.live) assert.doesNotMatch(card(e.label), /Coming soon/, e.id);
      else assert.match(card(e.label), /Coming soon/, e.id);
    }

    const api1 = await get(app.base, "/c/API1-2023");
    assert.equal(api1.status, 200);
    assert.match(api1.body, /<nav class="crumbs" aria-label="Breadcrumb"><a href="\/#lab-owasp-api-top10-2023">OWASP API Security Top 10 lab<\/a><\/nav>/);
    const apiRows = api1.body.match(/<li class="variant-row">[\s\S]*?<\/li>/g)!;
    assert.equal(apiRows.length, 2);
    for (const r of apiRows) assert.match(r, /<p class="variant-origin">From A01:2021 Broken Access Control<\/p>/);
    const api5Rows = (await get(app.base, "/c/API5-2023")).body.match(/<li class="variant-row">[\s\S]*?<\/li>/g)!;
    assert.match(api5Rows[2]!, /href="\/v\/fail-open-authorization"/);
    assert.match(api5Rows[2]!, /<p class="variant-origin">From A10:2025 Mishandling of Exceptional Conditions<\/p>/);

    const cat = await get(app.base, "/c/A01-2025");
    assert.equal(cat.status, 200);
    assert.equal(cat.body.match(/<li class="variant-row">/g)?.length, 21);
    assert.match(cat.body, /<nav class="crumbs" aria-label="Breadcrumb"><a href="\/#lab-owasp-top10-2025">OWASP Top 10:2025 lab<\/a><\/nav>/);
    assert.match(cat.body, /<p class="category-id">A01:2025<\/p>/);
    assert.match(cat.body, /<title>A01:2025 Broken Access Control · The Broken Lab<\/title>/);
    assert.match(cat.body, /aria-label="Read about it on owasp.org: A01:2025 Broken Access Control"/);
    assert.ok(cat.body.includes('href="/v/ssrf-link-preview"'));

    const lesson = await get(app.base, "/v/ssrf-link-preview");
    assert.equal(lesson.status, 200);
    assert.match(lesson.body, /<nav class="crumbs" aria-label="Breadcrumb"><a href="\/c\/A10">A10 Server-Side Request Forgery<\/a>/);
    // The 2021 lab's page for the same category still lists only its home lessons.
    const a10 = await get(app.base, "/c/A10");
    assert.equal(a10.body.match(/<li class="variant-row">/g)?.length, 8);
  } finally {
    await app.close();
  }
});

test("over the real content: origin notes on cross-listed rows and the lesson's 2025 listing line", async () => {
  const real = await loadCatalog(new URL("../../content", import.meta.url).pathname, VARS);
  const app = await listen(createPublicApp({ ...deps, catalog: real }));
  try {
    const cat = await get(app.base, "/c/A01-2025");
    const row = (id: string) => new RegExp(`<li class="variant-row">(?:(?!</li>)[\\s\\S])*?href="/v/${id}"[\\s\\S]*?</li>`).exec(cat.body)![0];
    assert.match(row("ssrf-link-preview"), /<p class="variant-origin">From A10:2021 Server-Side Request Forgery<\/p>/);
    assert.match(row("idor-invoice-id"), /<p class="variant-origin">From A01:2021 Broken Access Control<\/p>/);
    const rows = cat.body.match(/<li class="variant-row">[\s\S]*?<\/li>/g)!;
    assert.equal(rows.length, 21);
    assert.equal(cat.body.match(/class="variant-origin"/g)?.length, 21, "every row of A01:2025 is cross-listed");
    const own = await get(app.base, "/c/A01");
    assert.doesNotMatch(own.body, /variant-origin/);

    const lesson = await get(app.base, "/v/ssrf-link-preview");
    assert.deepEqual(lesson.body.match(/<p class="lesson-also">[\s\S]*?<\/p>/g), [
      '<p class="lesson-also">In the 2025 edition: <a href="/c/A01-2025">A01:2025 Broken Access Control</a></p>',
      '<p class="lesson-also">In the API Security Top 10: <a href="/c/API7-2023">API7:2023 Server Side Request Forgery</a></p>',
    ]);
    const idor = await get(app.base, "/v/idor-invoice-id");
    assert.deepEqual(idor.body.match(/<p class="lesson-also">[\s\S]*?<\/p>/g), [
      '<p class="lesson-also">In the 2025 edition: <a href="/c/A01-2025">A01:2025 Broken Access Control</a></p>',
      '<p class="lesson-also">In the API Security Top 10: <a href="/c/API1-2023">API1:2023 Broken Object Level Authorization</a></p>',
    ]);
    const title = /<div class="lesson-title" data-lesson-title>[\s\S]*?<\/div>\s*<\/div>/.exec(lesson.body)![0];
    assert.doesNotMatch(title, /lesson-also/);
    const ve = await get(app.base, "/v/verbose-errors");
    assert.match(ve.body, /In the 2025 edition: <a href="\/c\/A10-2025">A10:2025 Mishandling of Exceptional Conditions<\/a>/);

    // A lesson whose home is a 2025 category has no 2025 line, only the API lab's, and its home page has no origin note.
    const home2025 = await get(app.base, "/v/fail-open-authorization");
    assert.equal(home2025.status, 200);
    assert.deepEqual(home2025.body.match(/<p class="lesson-also">[\s\S]*?<\/p>/g), [
      '<p class="lesson-also">In the API Security Top 10: <a href="/c/API5-2023">API5:2023 Broken Function Level Authorization</a></p>',
    ]);
    const a10 = await get(app.base, "/c/A10-2025");
    const failOpen = new RegExp(`<li class="variant-row">(?:(?!</li>)[\\s\\S])*?href="/v/fail-open-authorization"[\\s\\S]*?</li>`).exec(a10.body)![0];
    assert.doesNotMatch(failOpen, /variant-origin/);
    assert.match(new RegExp(`<li class="variant-row">(?:(?!</li>)[\\s\\S])*?href="/v/verbose-errors"[\\s\\S]*?</li>`).exec(a10.body)![0], /From A05:2021 Security Misconfiguration/);
  } finally {
    await app.close();
  }
});

test("over the real content: the lesson index's 2025 place, the Agenda page's two groupings and the window's place", async () => {
  const real = await loadCatalog(new URL("../../content", import.meta.url).pathname, VARS);
  const app = await listen(createPublicApp({ ...deps, catalog: real }));
  try {
    const homes = real.flatMap((c) => c.variants);
    const { status, body } = await get(app.base, "/agenda");
    assert.equal(status, 200);
    const index = /<ol hidden data-lesson-index>([\s\S]*?)<\/ol>/.exec(body)![1]!;
    const ids = [...index.matchAll(/<li data-id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(ids.length, homes.length, "one li per lesson");
    assert.equal(new Set(ids).size, ids.length, "each lesson once");
    assert.match(index, /<li data-id="ssrf-link-preview" [^>]*data-category="A10" data-category-name="Server-Side Request Forgery" data-places="A01-2025 API7-2023" [^>]*><\/li>/);
    assert.match(index, /<li data-id="idor-invoice-id" [^>]*data-places="A01-2025 API1-2023" /);
    assert.match(index, /<li data-id="verbose-errors" [^>]*data-places="A10-2025 API8-2023" /);
    assert.match(index, /<li data-id="fail-open-authorization" [^>]*data-places="API5-2023" /);
    assert.doesNotMatch(/<li data-id="transfer-without-rollback" [^>]*>/.exec(index)![0], /data-places/, "listed only in its home lab");
    assert.doesNotMatch(index, /data-category-2025/);
    const listed2025 = new Set(real.filter((c) => c.labId === LAB_2025).flatMap((c) => c.shown.map((v) => v.meta.id)));
    const listedElsewhere = homes.filter((v) => listingsOf(real, v.meta.id).length > 0);
    assert.equal(index.match(/data-places=/g)?.length, listedElsewhere.length, "every lesson another lab lists");

    // One grouping per lab that lists lessons, each with one slot per lesson; one checkbox per lesson, in the first.
    const labIds = [...new Set(real.filter((c) => c.shown.length > 0).map((c) => c.labId))];
    assert.deepEqual(labIds, ["owasp-top10-2021", LAB_2025, LAB_API_2023, LAB_LLM_2025, LAB_CICD]);
    const lists = [...body.matchAll(/<div class="agenda-grouping-list" data-agenda-grouping="([^"]+)"( hidden)?>([\s\S]*?)<\/div>(?=\s*(?:<div class="agenda-grouping-list"|<\/section>))/g)];
    assert.deepEqual(lists.map((m) => m[1]), labIds);
    assert.deepEqual(lists.map((m) => Boolean(m[2])), labIds.map((_, i) => i > 0), "all but the first hidden");
    const [g2021, g2025, gApi, gLlm, gCicd] = lists.map((m) => m[3]!);
    assert.equal(body.match(/id="pick-ssrf-link-preview"/g)?.length, 1);
    assert.equal(g2021!.match(/data-agenda-pick /g)?.length, homes.length);
    assert.doesNotMatch(g2025!, /data-agenda-pick/);
    assert.doesNotMatch(gApi!, /data-agenda-pick/);
    assert.doesNotMatch(gLlm!, /data-agenda-pick/);
    assert.doesNotMatch(gCicd!, /data-agenda-pick/);
    for (const g of [g2021!, g2025!, gApi!, gLlm!, gCicd!]) {
      const slotIds = [...g.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]);
      assert.equal(slotIds.length, homes.length, "one slot per lesson");
      assert.equal(new Set(slotIds).size, homes.length);
    }
    for (const v of homes) assert.equal(body.match(new RegExp(`id="pick-${v.meta.id}"`, "g"))?.length, 1, v.meta.id);
    assert.match(g2021!, /<legend><span class="agenda-cat-id">A10<\/span> <span class="agenda-cat-name">Server-Side Request Forgery<\/span>/);
    assert.doesNotMatch(g2021!, /data-agenda-category="A10-2025"/, "no 2025 category in the 2021 grouping");
    // The 2021 grouping ends in "Not in this lab": the lessons it doesn't list, in catalog home order.
    const listed2021 = new Set(real.filter((c) => c.labId === "owasp-top10-2021").flatMap((c) => c.shown.map((v) => v.meta.id)));
    const notIn2021 = homes.map((v) => v.meta.id).filter((id) => !listed2021.has(id));
    assert.ok(notIn2021.includes("fail-open-authorization") && notIn2021.includes("transfer-without-rollback"));
    const none = /<fieldset class="agenda-category" data-agenda-category="none">([\s\S]*?)<\/fieldset>\s*$/.exec(g2021!);
    assert.ok(none, "the 2021 grouping ends in Not in this lab");
    assert.match(none[1]!, new RegExp(`<legend><span class="agenda-cat-name">Not in this lab</span> <span class="agenda-cat-count">${notIn2021.length} lessons</span></legend>`));
    assert.deepEqual([...none[1]!.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), notIn2021);
    const notIn2025 = homes.map((v) => v.meta.id).filter((id) => !listed2025.has(id));
    if (notIn2025.length === 0) assert.doesNotMatch(g2025!, /data-agenda-category="none"/);
    else {
      const none2025 = /<fieldset class="agenda-category" data-agenda-category="none">([\s\S]*?)<\/fieldset>\s*$/.exec(g2025!);
      assert.ok(none2025, "the 2025 grouping ends in Not in this lab");
      assert.deepEqual([...none2025[1]!.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), notIn2025);
    }
    // The API grouping: its categories by their lists (API1:2023 first), then Not in this lab with every other lesson.
    const listedApi = new Set(real.filter((c) => c.labId === LAB_API_2023).flatMap((c) => c.shown.map((v) => v.meta.id)));
    const api1 = /<fieldset class="agenda-category" data-agenda-category="API1-2023">([\s\S]*?)<\/fieldset>/.exec(gApi!)![1]!;
    assert.match(api1, /<legend><span class="agenda-cat-id">API1:2023<\/span> <span class="agenda-cat-name">Broken Object Level Authorization<\/span> <span class="agenda-cat-count">2 lessons<\/span><\/legend>/);
    assert.deepEqual([...api1.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), ["idor-invoice-id", "horizontal-password"]);
    const notInApi = homes.map((v) => v.meta.id).filter((id) => !listedApi.has(id));
    assert.equal(notInApi.length, homes.length - listedApi.size);
    const noneApi = /<fieldset class="agenda-category" data-agenda-category="none">([\s\S]*?)<\/fieldset>\s*$/.exec(gApi!);
    assert.ok(noneApi, "the API grouping ends in Not in this lab");
    assert.match(noneApi[1]!, new RegExp(`<legend><span class="agenda-cat-name">Not in this lab</span> <span class="agenda-cat-count">${notInApi.length} lessons</span></legend>`));
    assert.deepEqual([...noneApi[1]!.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), notInApi);
    const a01 = /<fieldset class="agenda-category" data-agenda-category="A01-2025">([\s\S]*?)<\/fieldset>/.exec(g2025!)![1]!;
    assert.match(a01, /<legend><span class="agenda-cat-id">A01:2025<\/span> <span class="agenda-cat-name">Broken Access Control<\/span> <span class="agenda-cat-count">21 lessons<\/span><\/legend>/);
    const slots = [...a01.matchAll(/<li class="agenda-slot" data-pick-slot="([^"]+)"><\/li>/g)].map((m) => m[1]);
    assert.deepEqual(slots, real.find((c) => c.id === "A01-2025")!.shown.map((v) => v.meta.id));
    assert.doesNotMatch(body, /<span class="agenda-cat-id">A\d\d-2025<\/span>/, "labels, never raw ids (P-F11)");
    assert.match(body, /<fieldset class="agenda-grouping" data-agenda-grouping-choice hidden>\s*<legend>Group lessons by<\/legend>/);
    const radios = [...body.matchAll(/<input type="radio" name="agenda-grouping" id="agenda-grouping-([^"]+)" value="([^"]+)"( checked)?><label for="agenda-grouping-[^"]+">([^<]+)<\/label>/g)];
    assert.deepEqual(radios.map((m) => [m[1], m[2], Boolean(m[3]), m[4]]), [
      ["owasp-top10-2021", "owasp-top10-2021", true, "2021 edition"],
      ["owasp-top10-2025", "owasp-top10-2025", false, "2025 edition"],
      ["owasp-api-top10-2023", "owasp-api-top10-2023", false, "API Security 2023"],
      ["owasp-llm-top10-2025", "owasp-llm-top10-2025", false, "LLM Top 10 2025"],
      ["owasp-cicd-top10", "owasp-cicd-top10", false, "CI/CD Top 10"],
    ]);
    // The LLM lab's grouping (its first lesson, rag-hr-leak, made it one): LLM01, LLM02, LLM05, LLM06 and LLM07 list their
    // own lessons, and every other lesson is under Not in this lab.
    const llm01 = /<fieldset class="agenda-category" data-agenda-category="LLM01-2025">([\s\S]*?)<\/fieldset>/.exec(gLlm!)![1]!;
    assert.match(llm01, /<span class="agenda-cat-id">LLM01:2025<\/span> <span class="agenda-cat-name">Prompt Injection<\/span> <span class="agenda-cat-count">1 lesson<\/span>/);
    assert.deepEqual([...llm01.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), ["review-summary-injection"]);
    const llm02 = /<fieldset class="agenda-category" data-agenda-category="LLM02-2025">([\s\S]*?)<\/fieldset>/.exec(gLlm!)![1]!;
    assert.match(llm02, /<span class="agenda-cat-id">LLM02:2025<\/span> <span class="agenda-cat-name">Sensitive Information Disclosure<\/span> <span class="agenda-cat-count">1 lesson<\/span>/);
    assert.deepEqual([...llm02.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), ["rag-hr-leak"]);
    const llm05 = /<fieldset class="agenda-category" data-agenda-category="LLM05-2025">([\s\S]*?)<\/fieldset>/.exec(gLlm!)![1]!;
    assert.match(llm05, /<span class="agenda-cat-id">LLM05:2025<\/span> <span class="agenda-cat-name">Improper Output Handling<\/span> <span class="agenda-cat-count">1 lesson<\/span>/);
    assert.deepEqual([...llm05.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), ["chat-reply-xss"]);
    const llm06 = /<fieldset class="agenda-category" data-agenda-category="LLM06-2025">([\s\S]*?)<\/fieldset>/.exec(gLlm!)![1]!;
    assert.match(llm06, /<span class="agenda-cat-id">LLM06:2025<\/span> <span class="agenda-cat-name">Excessive Agency<\/span> <span class="agenda-cat-count">1 lesson<\/span>/);
    assert.deepEqual([...llm06.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), ["support-agent-refund"]);
    const llm07 = /<fieldset class="agenda-category" data-agenda-category="LLM07-2025">([\s\S]*?)<\/fieldset>/.exec(gLlm!)![1]!;
    assert.match(llm07, /<span class="agenda-cat-id">LLM07:2025<\/span> <span class="agenda-cat-name">System Prompt Leakage<\/span> <span class="agenda-cat-count">1 lesson<\/span>/);
    assert.deepEqual([...llm07.matchAll(/data-pick-slot="([^"]+)"/g)].map((m) => m[1]), ["system-prompt-secret"]);
    const noneLlm = /<fieldset class="agenda-category" data-agenda-category="none">([\s\S]*?)<\/fieldset>\s*$/.exec(gLlm!);
    assert.ok(noneLlm, "the LLM grouping ends in Not in this lab");
    assert.equal([...noneLlm[1]!.matchAll(/data-pick-slot="([^"]+)"/g)].length, homes.length - 5);
    // The CI/CD lab's grouping: its own release-tag-bypass under CICD-SEC-1, stale-contractor-token under CICD-SEC-2,
    // poisoned-pipeline under CICD-SEC-4 and history-rewrite-unlogged under CICD-SEC-10, and its three cross-listed
    // lessons under CICD-SEC-3, -6 and -9 (a category with no lesson yet has no fieldset), then every other lesson under
    // Not in this lab.
    const cicdCats = [...gCicd!.matchAll(/<fieldset class="agenda-category" data-agenda-category="([^"]+)">([\s\S]*?)<\/fieldset>/g)];
    const CICD_LISTED = ["release-tag-bypass", "stale-contractor-token", "dependency-confusion", "poisoned-pipeline", "exposed-git", "unsigned-update", "history-rewrite-unlogged"];
    assert.deepEqual(cicdCats.map((m) => [m[1], [...m[2]!.matchAll(/data-pick-slot="([^"]+)"/g)].map((x) => x[1])]), [
      ["CICD-SEC-1", ["release-tag-bypass"]],
      ["CICD-SEC-2", ["stale-contractor-token"]],
      ["CICD-SEC-3", ["dependency-confusion"]],
      ["CICD-SEC-4", ["poisoned-pipeline"]],
      ["CICD-SEC-6", ["exposed-git"]],
      ["CICD-SEC-9", ["unsigned-update"]],
      ["CICD-SEC-10", ["history-rewrite-unlogged"]],
      ["none", homes.map((v) => v.meta.id).filter((id) => !CICD_LISTED.includes(id))],
    ]);
    assert.match(cicdCats[2]![2]!, /<legend><span class="agenda-cat-id">CICD-SEC-3<\/span> <span class="agenda-cat-name">Dependency Chain Abuse<\/span> <span class="agenda-cat-count">1 lesson<\/span><\/legend>/);

    const pw = await get(app.base, "/presenter-window?lesson=ssrf-link-preview");
    assert.match(pw.body, /<header class="pw-head">[\s\S]*?<p class="pw-place">A10 Server-Side Request Forgery · A01:2025 · API7:2023<\/p>[\s\S]*?<\/header>/);
    const pwUpdate = await get(app.base, "/presenter-window?lesson=unsigned-update");
    assert.match(pwUpdate.body, /<p class="pw-place">A08 Software and Data Integrity Failures · A08:2025 · CICD-SEC-9<\/p>/);
    const pwIdor = await get(app.base, "/presenter-window?lesson=idor-invoice-id");
    assert.match(pwIdor.body, /<p class="pw-place">A01 Broken Access Control · A01:2025 · API1:2023<\/p>/);
  } finally {
    await app.close();
  }
});

test("a fixture lab without the 2025 lab has no origin notes and no lesson-also line", async () => {
  const cat = await get(srv.base, "/c/A03");
  assert.doesNotMatch(cat.body, /variant-origin/);
  const lesson = await get(srv.base, "/v/sqli-auth-bypass");
  assert.doesNotMatch(lesson.body, /lesson-also/);
});

test("with three fixture labs, a lesson page has one lesson-also line per other lab's listing, in lab order", async () => {
  const lab = (id: string, listedAs: string, cat: string, name: string) => ({
    id, title: `${id} title`, edition: `${id} edition`, year: "2027", summary: "S.", infoLinkLabel: "Read more", listedAs, groupingLabel: id,
    categories: [{ id: cat, name, summary: "S.", infoUrl: `https://example.org/${cat}`, icon: "a01", lessons: ["sqli-auth-bypass"] }],
  });
  const labs = [...FIXTURE_LABS, lab("second-lab", "second list", "API3-2023", "Second place"), lab("third-lab", "third list", "Z01", "Third place")];
  const catalog = await loadCatalog(deps.config.contentDir, VARS, labs);
  const app = await listen(createPublicApp({ ...deps, catalog }));
  try {
    const lesson = await get(app.base, "/v/sqli-auth-bypass");
    assert.equal(lesson.status, 200);
    const lines = lesson.body.match(/<p class="lesson-also">[\s\S]*?<\/p>/g);
    assert.deepEqual(lines, [
      '<p class="lesson-also">In the second list: <a href="/c/API3-2023">API3:2023 Second place</a></p>',
      '<p class="lesson-also">In the third list: <a href="/c/Z01">Z01 Third place</a></p>',
    ]);
    const title = /<div class="lesson-title" data-lesson-title>[\s\S]*?<\/div>\s*<\/div>/.exec(lesson.body)![0];
    assert.doesNotMatch(title, /lesson-also/);
    const pw = await get(app.base, "/presenter-window?lesson=sqli-auth-bypass");
    assert.match(pw.body, /<p class="pw-place">A03 Injection · API3:2023 · Z01<\/p>/);
  } finally {
    await app.close();
  }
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
  assert.equal(body.match(/<a data-step=/g)?.length, 5);
  assert.match(body, /data-switch/);
  for (const m of ["vulnerable", "naive", "fixed"]) assert.ok(body.includes(`data-mode="${m}"`), m);
  assert.match(body, /<figure class="cmd" data-where="victim"[ >]/);
  assert.match(body, /<figure class="cmd" data-where="attacker-terminal"[ >]/);
  assert.match(body, /data-trace[^>]*data-variant="sqli-auth-bypass"/);
  assert.match(body, /data-reset/);
});

test("a Demo step with victim fences renders Open in Victim and Run, with no inline script", async () => {
  const victimDeps = await makeDeps({ catalog: await loadCatalog(new URL("../fixtures/content-victim", import.meta.url).pathname, VARS, FIXTURE_LABS) });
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
  // guide-2-wait: the step's own wait for its answer, as whole seconds; a step without one has no attribute.
  const lis = body.match(/<li data-guide-step [^>]*>/g)!;
  assert.match(lis[1]!, / data-wait="20" hidden>$/);
  assert.doesNotMatch(lis[0]!, /data-wait/);
  assert.match(body, /<button type="button" class="btn guide-start" data-guide-start aria-controls="guide" aria-expanded="false" aria-keyshortcuts="G" data-keyshortcuts="G" title="Guided presentation \(G\)">Guided presentation<\/button>/);
  assert.match(body, /<div class="stage" id="guide" data-guide data-fences="2" data-closing="2" data-stage-view="victim" data-theme="dark" role="region" aria-labelledby="stage-title" hidden>/);
  assert.match(body, /<div class="stage-intro" data-guide-intro><p class="stage-kicker">Guided presentation<\/p><h2 class="stage-title" id="stage-title">Logging in without a password<\/h2><p class="stage-lead">2 steps, then the fix and a recap\. Press → to start\.<\/p><\/div>/);
  // The fix slide: the Fix step's text on the left, the real diff (escaped) and its file names on the right, both hidden until the end.
  assert.match(body, /<\/ol>\n<div class="guide-fix" data-guide-fix hidden><p class="stage-kicker guide-perspective">The fix<\/p><h3 class="guide-caption">Use parameterised queries\.<\/h3><\/div>\n<\/section>/);
  assert.match(body, /<div class="stage-view" data-stage-box><div class="stage-fix-code" data-stage-fix-code hidden><p class="stage-fix-file"><span class="stage-fix-dir">shop\/src\/variants\/sqli-auth-bypass\/<\/span>vulnerable\.ts → fixed\.ts<\/p><div class="stage-fix-scroll" tabindex="0" role="region" aria-label="The fix in code"><pre class="diff" role="group" aria-label="Vulnerable code compared with fixed code"><code><span class="diff-line del" data-first-code>const q = &#39;a&#39; \+ &lt;input&gt;;<\/span><span class="diff-line add">const q = &#39;\?&#39;;<\/span><\/code><\/pre><\/div><\/div><\/div>/);
  // The bot's status sits outside the card, so it can lie over the live view (the card's stacking context is below it).
  assert.match(body, /<\/div>\n<p class="stage-bot" data-stage-bot role="status" hidden><\/p>\n<nav class="stage-bar" aria-label="Guided presentation">/);
  assert.match(body, /<p class="stage-count" data-guide-count>Step 0 \/ 4<\/p>/);
  const pills = [...body.matchAll(/<li class="stage-pill" data-stage-pill="([a-z]+)"( aria-current="step")?><span class="stage-pill-n">(\d)<\/span> <span class="stage-pill-name">([^<]+)<\/span><\/li>/g)].map((m) => [m[1], m[2] !== undefined, m[3], m[4]]);
  assert.deepEqual(pills, [["attack", true, "1", "Attack"], ["fix", false, "2", "Fix"], ["summary", false, "3", "Recap"]]);
  // Every lesson ends with the recap slide (its summary-* keys are required).
  assert.match(body, /<div class="stage-summary" data-guide-summary role="region" aria-label="Recap" tabindex="0" hidden>/);
  assert.match(body, /<button type="button" class="stage-menu-button" data-stage-menu aria-expanded="false" aria-controls="stage-menu">More<\/button>\s*<div class="stage-menu" id="stage-menu" hidden>/);
  assert.match(body, /<button type="button" class="stage-menu-item" data-guide-replay aria-keyshortcuts="Shift\+R" data-keyshortcuts="Shift\+R">Reset and replay to here<\/button><button type="button" class="stage-menu-item" data-guide-presenter-window aria-keyshortcuts="W" data-keyshortcuts="W">Presenter window<\/button><button type="button" class="stage-menu-item" data-guide-exit>Exit<\/button>/);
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

test("the stage runs only the Demo's Vulnerable part; the fix slide holds the Fix step's lead and points, escaped, with inline code", async () => {
  const content = await mkdtemp(join(tmpdir(), "content-"));
  try {
    await mkdir(join(content, "A03/sql-injection"), { recursive: true });
    const fence = (where: string, text: string) => `\`\`\`${where}\n${text}\n\`\`\``;
    const demo = ["**1. Vulnerable.** Open it.", fence("victim-link", "a"), fence("attacker-terminal", "id"), "**2. Naive fix.** Again.", fence("victim-link", "b"), "**3. Fixed.** Once more.", fence("victim-link", "c")].join("\n\n");
    const fix = ["Bind the `<value>`. Then it is data:", "```ts\nx\n```", "- **One.** `a & b`;", "- two <i>", "**Why the naive fix failed.** It guessed.", "- naive point"].join("\n\n");
    await writeFile(
      join(content, "A03/sql-injection/two-parts.md"),
      `---\nid: sqli-auth-bypass\ncategory: A03\nvulnerability: SQL injection\ntitle: Two parts\ntarget: shop\nentry: /login\nmodes: vulnerable, naive, fixed\ncwe: CWE-89\nseverity: 3\nseverity_reason: r\nsummary-vulnerability: v\nsummary-exploit: e\nsummary-fix: f\ncheatsheet: https://example.org\nsource: shop/src/variants/sqli-auth-bypass\n---\n## What\n\nw\n\n## Demo\n\n${demo}\n\n## Why\n\ny\n\n## Fix\n\n${fix}\n\n## Recap\n\n[CWE-89](https://cwe.mitre.org/data/definitions/89.html)\n`,
    );
    const app = await listen(createPublicApp({ ...deps, catalog: await loadCatalog(content, VARS, FIXTURE_LABS) }));
    try {
      const { body } = await get(app.base, "/v/sqli-auth-bypass?step=2");
      const items = [...body.matchAll(/<li data-guide-step data-n="(\d+)" data-where="([^"]+)" data-figure="(\d+)" data-mode="([a-z]+)"/g)].map((m) => m.slice(1));
      assert.deepEqual(items, [["1", "victim-link", "0", "vulnerable"], ["2", "attacker-terminal", "1", "vulnerable"]]);
      // The deck keeps all four fences; the stage checks them against data-fences.
      assert.equal(body.match(/<figure class="cmd"/g)?.length, 4);
      assert.match(body, /data-guide data-fences="4"/);
      assert.match(body, /<p class="stage-count" data-guide-count>Step 0 \/ 4<\/p>/);
      assert.match(
        body,
        /<div class="guide-fix" data-guide-fix hidden><p class="stage-kicker guide-perspective">The fix<\/p><h3 class="guide-caption">Bind the <code>&lt;value&gt;<\/code>\.<\/h3><p class="guide-lead">Then it is data\.<\/p><ul class="guide-fix-points"><li>One\. <code>a &amp; b<\/code><\/li><li>two &lt;i&gt;<\/li><\/ul><\/div>/,
      );
      assert.doesNotMatch(body, /naive point/);
    } finally {
      await app.close();
    }
  } finally {
    await rm(content, { recursive: true, force: true });
  }
});

test("the stage ends with a recap slide: three pills, the count, the blocks, the stars and the CWE, escaped", async () => {
  const content = await mkdtemp(join(tmpdir(), "content-"));
  try {
    await mkdir(join(content, "A03/sql-injection"), { recursive: true });
    const summary = "summary-vulnerability: The query glues `name` into the <b>SQL</b>.\nsummary-exploit: `admin' --` signs in & lands on the back office.\nsummary-fix: A bound parameter.\n";
    const demo = "**1. Vulnerable.** Open it.\n\n```victim-link\na\n```\n\n```attacker-terminal\nid\n```";
    const recap = "- Never glue input.\n- Weakness: [CWE-89: Improper Neutralization of Special Elements\n  used in an SQL Command](https://cwe.mitre.org/data/definitions/89.html).";
    await writeFile(
      join(content, "A03/sql-injection/recap.md"),
      `---\nid: sqli-auth-bypass\ncategory: A03\nvulnerability: SQL injection\ntitle: Recap <i>title</i>\ntarget: shop\nentry: /login\nmodes: vulnerable, fixed\ncwe: CWE-89\nseverity: 4\nseverity_reason: Every <account>\ncheatsheet: https://example.org\nsource: shop/src/variants/sqli-auth-bypass\n${summary}---\n## What\n\nw\n\n## Demo\n\n${demo}\n\n## Why\n\ny\n\n## Fix\n\nBind it.\n\n## Recap\n\n${recap}\n`,
    );
    const app = await listen(createPublicApp({ ...deps, catalog: await loadCatalog(content, VARS, FIXTURE_LABS) }));
    try {
      const { body } = await get(app.base, "/v/sqli-auth-bypass?step=2");
      assert.match(body, /<div class="stage" id="guide" data-guide data-fences="2" data-closing="2" data-stage-view="victim"/);
      assert.match(body, /<p class="stage-count" data-guide-count>Step 0 \/ 4<\/p>/);
      assert.match(body, /<p class="stage-lead">2 steps, then the fix and a recap\. Press → to start\.<\/p>/);
      const pills = [...body.matchAll(/<li class="stage-pill" data-stage-pill="([a-z]+)"( aria-current="step")?><span class="stage-pill-n">(\d)<\/span> <span class="stage-pill-name">([^<]+)<\/span><\/li>/g)].map((m) => [m[1], m[2] !== undefined, m[3], m[4]]);
      assert.deepEqual(pills, [["attack", true, "1", "Attack"], ["fix", false, "2", "Fix"], ["summary", false, "3", "Recap"]]);
      // Focusable with a name: on a phone the layer scrolls, and a keyboard scrolls it.
      const layer = /<div class="stage-summary" data-guide-summary role="region" aria-label="Recap" tabindex="0" hidden>([\s\S]*?)<\/div>\n<\/div>\n<div class="stage-shield"/.exec(body)?.[1];
      assert.ok(layer, "the recap layer is the card's last child, hidden");
      assert.match(layer, /<p class="stage-kicker">Recap<\/p><h2 class="stage-summary-title">Recap &lt;i&gt;title&lt;\/i&gt;<\/h2>/);
      const blocks = [...layer.matchAll(/<li class="stage-summary-block" data-summary="([a-z]+)"><h3>([^<]+)<\/h3><p>(.*?)<\/p><\/li>/g)].map((m) => m.slice(1));
      assert.deepEqual(blocks, [
        ["vulnerability", "Vulnerability", "The query glues <code>name</code> into the &lt;b&gt;SQL&lt;/b&gt;."],
        ["exploit", "Exploit", "<code>admin&#39; --</code> signs in &amp; lands on the back office."],
        ["fix", "Fix", "A bound parameter."],
      ]);
      assert.match(layer, /<span class="severity" role="img" aria-label="Severity 4 of 5" title="Severity 4 of 5: Every &lt;account&gt;" data-severity="4">/);
      assert.match(layer, /<span class="severity-reason">Every &lt;account&gt;<\/span>/);
      // The CWE is the Recap's own link text, as text on the slide (no link).
      assert.match(layer, /<span class="stage-summary-cwe">CWE-89: Improper Neutralization of Special Elements used in an SQL Command<\/span>/);
      assert.doesNotMatch(layer, /<a /);
    } finally {
      await app.close();
    }
  } finally {
    await rm(content, { recursive: true, force: true });
  }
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

test("a lesson page carries its id, step and mode, the hidden agenda bar with N and Shift+N, and the lesson index once", async () => {
  const lessons = deps.catalog.flatMap((c) => c.variants);
  for (const [step, mode] of [[1, "vulnerable"], [2, "fixed"], [5, "naive"]] as const) {
    const { body } = await get(srv.base, `/v/sqli-auth-bypass?step=${step}&mode=${mode}`);
    assert.match(body, new RegExp(`<section class="page lesson" data-lesson="sqli-auth-bypass" data-step="${step}" data-mode="${mode}">`), `step ${step}`);
    assert.ok(body.includes('<div class="agenda-bar" data-agenda-bar hidden>'), `the hidden agenda bar, step ${step}`);
    assert.match(body, /<button type="button" class="btn btn-quiet agenda-bar-prev" data-agenda-prev aria-keyshortcuts="Shift\+N" data-keyshortcuts="Shift\+N">Previous lesson<\/button>/);
    assert.match(body, /<button type="button" class="btn agenda-bar-next" data-agenda-next aria-keyshortcuts="N" data-keyshortcuts="N">Next lesson<\/button>/);
    assert.match(body, /<p class="agenda-bar-status" data-agenda-status role="status" aria-live="polite"><\/p>/);
    // The bar sits right under the steps nav.
    assert.ok(body.indexOf('class="steps-nav"') < body.indexOf("data-agenda-bar"));
    assert.ok(body.indexOf("data-agenda-bar") < body.indexOf('class="lesson-body'));
    assert.match(body, /<span data-agenda-key hidden><kbd class="lg-kbd">N<\/kbd> next lesson<\/span>/);
    const index = body.match(/<ol hidden data-lesson-index>([\s\S]*?)<\/ol>/g);
    assert.equal(index?.length, 1, "one lesson index");
    assert.equal(index[0]!.match(/<li /g)?.length, lessons.length);
  }
});

test("the Demo's stage has the agenda position in its bar and the recap's hidden Next lesson button; other steps have neither", async () => {
  const { body } = await get(srv.base, "/v/sqli-auth-bypass?step=2");
  assert.match(body, /<p class="stage-count" data-guide-count>Step 0 \/ 4<\/p>\n<p class="stage-agenda" data-stage-agenda role="status" hidden><\/p>/);
  assert.match(body, /<p class="stage-next-lesson" data-guide-next-lesson-row hidden><button type="button" class="btn stage-next-lesson-button" data-guide-next-lesson aria-keyshortcuts="N" data-keyshortcuts="N">Next lesson<\/button><\/p>/);
  // Inside the recap's layer.
  const layer = body.slice(body.indexOf("data-guide-summary"), body.indexOf('<div class="stage-shield"'));
  assert.ok(layer.includes("data-guide-next-lesson-row"));
  for (const step of [1, 3]) {
    const other = (await get(srv.base, `/v/sqli-auth-bypass?step=${step}`)).body;
    assert.doesNotMatch(other, /data-stage-agenda|data-guide-next-lesson/, `step ${step}`);
  }
});

test("About lists N and Shift+N, and the switch sentence names N", async () => {
  const { body } = await get(srv.base, "/about");
  assert.match(body, /<dt><kbd class="lg-kbd">N<\/kbd><\/dt><dd>Next lesson of the talk \(with a talk started on the Agenda page\)<\/dd>/);
  assert.match(body, /<dt><kbd class="lg-kbd">Shift<\/kbd> <kbd class="lg-kbd">N<\/kbd><\/dt><dd>Previous lesson of the talk<\/dd>/);
  assert.match(body, /The single-key shortcuts \(R, P, H, C, G, N, W, 1, 2 and 3\) can be turned off/);
  assert.match(body, /<dt><kbd class="lg-kbd">W<\/kbd><\/dt><dd>Open the presenter window: notes, the next step and the clock on a second screen<\/dd>/);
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

test("the Agenda page: a picker with one labelled checkbox per lesson, the hidden lesson index, the talk's controls", async () => {
  const { status, body } = await get(srv.base, "/agenda");
  assert.equal(status, 200);
  assert.match(body, /<title>Agenda · The Broken Lab<\/title>/);
  const lessons = deps.catalog.flatMap((c) => c.variants);
  const boxes = [...body.matchAll(/<input type="checkbox"[^>]*data-agenda-pick[^>]*>/g)].map((m) => m[0]);
  assert.equal(boxes.length, lessons.length);
  for (const box of boxes) {
    const id = /\bid="([^"]+)"/.exec(box)?.[1];
    assert.ok(id, box);
    assert.match(body, new RegExp(`<label for="${id}"`), `label for ${id}`);
  }
  for (const v of lessons) assert.match(body, new RegExp(`data-agenda-pick value="${v.meta.id}"`));
  // One fieldset per live category, its id and name as the legend.
  assert.match(body, /<fieldset class="agenda-category" data-agenda-category="A03">\s*<legend/);
  const index = /<ol hidden data-lesson-index>([\s\S]*?)<\/ol>/.exec(body);
  assert.ok(index, "the hidden lesson index");
  assert.equal(index[1]!.match(/<li /g)?.length, lessons.length);
  assert.match(index[1]!, /<li data-id="sqli-auth-bypass" data-title="Logging in without a password" data-category="A03" data-category-name="Injection" data-target="shop" data-target-label="shop" data-modes="vulnerable,naive,fixed" data-stage="true"><\/li>/);
  for (const sel of ["data-agenda-name", "data-agenda-list", "data-agenda-empty", "data-agenda-start", "data-agenda-end", "data-agenda-export", "data-agenda-import", "data-agenda-clear", "data-agenda-clear-confirm", "data-agenda-status"]) {
    assert.ok(body.includes(sel), sel);
  }
  assert.match(body, /<input [^>]*id="agenda-name"[^>]*maxlength="80"[^>]*data-agenda-name/);
  assert.match(body, /<label for="agenda-name">Talk name<\/label>/);
  assert.match(body, /<input type="file" [^>]*accept="application\/json,\.json"[^>]*data-agenda-import/);
  assert.match(body, /<label [^>]*for="agenda-import"[^>]*>Import…<\/label>/);
  assert.match(body, /<div [^>]*role="alertdialog"[^>]*data-agenda-clear-confirm[^>]*hidden>/);
  assert.match(body, /<p [^>]*data-agenda-status[^>]*role="status"/);
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(body), "no inline scripts");
  assert.equal(body.match(/<script/g)?.length, 1, "only the module");
  assert.doesNotMatch(body, /\son[a-z]+=/i, "no inline handlers");
  assert.ok(!/ style=/.test(body), "no inline styles");
});

test("the nav on every page links Labs, Agenda, Chains and About, in that order", async () => {
  for (const p of ["/", "/about", "/agenda", "/chains", "/c/A03", "/v/sqli-auth-bypass", "/nope"]) {
    const { body } = await get(srv.base, p);
    assert.match(body, /<a href="\/">Labs<\/a><a href="\/agenda">Agenda<\/a><a href="\/chains">Chains<\/a><a href="\/about">About<\/a>/, p);
  }
});

test("a lesson title holding markup renders escaped in the picker and the index", () => {
  const title = 'Bold <b>move</b> & "quote"';
  const catalog = deps.catalog.map((c) => ({ ...c, variants: c.variants.map((v) => ({ ...v, meta: { ...v.meta, title } })) }));
  const page = agendaView(catalog, deps.config).__html;
  assert.doesNotMatch(page, /<b>/);
  assert.match(page, /data-title="Bold &lt;b&gt;move&lt;\/b&gt; &amp; &quot;quote&quot;"/);
  assert.match(page, />Bold &lt;b&gt;move&lt;\/b&gt; &amp; &quot;quote&quot;</);
  assert.doesNotMatch(lessonIndex(catalog, deps.config).__html, /<b>/);
});

test("a reset-before lesson: data-reset-before in the index, and a Resets first badge described in the picker", () => {
  const catalog = deps.catalog.map((c) => ({
    ...c,
    variants: c.variants.map((v) => (v.meta.id === "sqli-auth-bypass" ? { ...v, meta: { ...v.meta, resetBefore: true as const } } : v)),
  }));
  const index = lessonIndex(catalog, deps.config).__html;
  assert.match(index, /<li data-id="sqli-auth-bypass" [^>]*data-stage="true" data-reset-before="true"><\/li>/);
  assert.equal(index.match(/data-reset-before=/g)?.length, 1, "only the lesson with the key");
  const page = agendaView(catalog, deps.config).__html;
  assert.match(page, /<span id="agenda-resets-desc" hidden>Resets its system before it opens\.<\/span>/);
  assert.match(page, /<input type="checkbox" id="pick-sqli-auth-bypass" data-agenda-pick value="sqli-auth-bypass" aria-describedby="agenda-resets-desc"><label for="pick-sqli-auth-bypass"><span class="agenda-pick-title">[^<]*<\/span> <span class="agenda-pick-vuln">[^<]*<\/span> <span class="agenda-badge">Resets first<\/span><\/label>/);
  assert.equal(page.match(/class="agenda-badge"/g)?.length, 1, "one badge");
  assert.equal(page.match(/aria-describedby="agenda-resets-desc"/g)?.length, 1);
});

// R11: speaker notes are for the presenter window only; no lesson page carries them.
test("a lesson's notes never reach any of its pages", async () => {
  const real = await loadCatalog(new URL("../../content", import.meta.url).pathname, VARS);
  const app = await listen(createPublicApp({ ...deps, catalog: real }));
  try {
    const notes = real.flatMap((c) => c.variants).find((v) => v.meta.id === "path-traversal")!.meta.notes;
    assert.ok(notes, "path-traversal has notes");
    const texts = [...Object.values(notes.steps ?? {}), notes.what, notes.why, notes.fix, notes.recap].filter((t): t is string => t !== undefined);
    assert.ok(texts.length >= 6, "what, three steps, fix and recap");
    for (let step = 1; step <= 5; step++) {
      const { status, body } = await get(app.base, `/v/path-traversal?step=${step}`);
      assert.equal(status, 200);
      for (const t of texts) assert.ok(!body.includes(t) && !body.includes(t.replaceAll("`", "")), `step ${step} holds a note: ${t.slice(0, 40)}`);
    }
  } finally {
    await app.close();
  }
});

// ---- the presenter window (R13 to R17) ----------------------------------------------------------------------------

/** The body of one `article[data-pw-panel="<id>"]`. */
function panel(body: string, id: string): string {
  const m = new RegExp(`<article class="pw-panel" data-pw-panel="${id}"[^>]*hidden>([\\s\\S]*?)</article>`).exec(body);
  assert.ok(m, `panel ${id}`);
  return m[1]!;
}

const text = (s: string) => s.replace(/<[^>]+>/g, "").replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

test("the presenter window renders one panel per state, with the notes, the why and the next step, on the bare layout", async () => {
  const real = await loadCatalog(new URL("../../content", import.meta.url).pathname, VARS);
  const app = await listen(createPublicApp({ ...deps, catalog: real }));
  try {
    const variant = real.flatMap((c) => c.variants).find((v) => v.meta.id === "path-traversal")!;
    const notes = variant.meta.notes!;
    const { status, body } = await get(app.base, "/presenter-window?lesson=path-traversal");
    assert.equal(status, 200);
    // F1: the window is no lesson page; its own section names the lesson as data-pw-lesson.
    assert.doesNotMatch(body, /class="page lesson"|section class="lesson|data-lesson="/);
    assert.match(body, /<section class="pw" data-presenter-window data-pw-lesson="path-traversal"/);
    assert.match(body, /<h1[^>]*>A policy viewer that opens any file on the server<\/h1>/);
    assert.match(body, /<p class="pw-connection" data-pw-connection role="status">/);
    assert.match(body, /<p class="pw-position" data-pw-position hidden><\/p>/);
    assert.match(body, /<p class="pw-time" role="timer" aria-labelledby="pw-talk-label" data-pw-talk>—<\/p>/);
    assert.match(body, /<p class="pw-time" role="timer" aria-labelledby="pw-lesson-label" data-pw-lesson-time>0:00<\/p>/);
    assert.match(body, /<p class="pw-time-label" id="pw-talk-label">Talk<\/p>/);
    assert.match(body, /<p class="pw-time-label" id="pw-lesson-label">This lesson<\/p>/);
    assert.match(body, /<button type="button" class="btn btn-quiet pw-restart" data-pw-restart>Restart the clock<\/button>/);
    assert.match(body, /<button type="button" class="btn btn-quiet pw-back" data-pw-back aria-disabled="true">Back<\/button>/);
    // The window's single keys are named on their buttons, as the stage's are (← → always work, so Back names none).
    assert.match(body, /<button type="button" class="btn pw-next" data-pw-next aria-disabled="true" aria-keyshortcuts="Space" data-keyshortcuts="Space">Next<\/button>/);
    assert.match(body, /<button type="button" class="btn btn-quiet pw-replay" data-pw-replay aria-disabled="true" aria-keyshortcuts="Shift\+R" data-keyshortcuts="Shift\+R">Reset and replay to here<\/button>/);
    assert.match(body, /<p class="lg-sr-only" data-pw-live aria-live="polite"><\/p>/);
    assert.equal(body.match(/<ol hidden data-lesson-index>/g)?.length, 1, "the lesson index");

    // R17: bare, no nav and no footer; the module, the skip link, main and the announce region stay.
    assert.doesNotMatch(body, /site-nav|site-footer|data-projector-toggle/);
    assert.match(body, /<a class="skip-link" href="#main">/);
    assert.match(body, /<main id="main" tabindex="-1">/);
    assert.match(body, /<p class="lg-sr-only" role="status" data-announce><\/p>/);
    assert.match(body, /<script type="module" src="\/js\/presenter\/client\/main.js">/);
    assert.equal(body.match(/<script/g)?.length, 1, "only the module");
    assert.ok(!/ style=/.test(body), "no inline styles");

    const ids = [...body.matchAll(/data-pw-panel="([a-z0-9-]+)"/g)].map((m) => m[1]);
    assert.deepEqual(ids, ["page-1", "page-2", "page-3", "page-4", "page-5", "intro", "attack-0", "attack-1", "attack-2", "fix", "summary"]);
    // Every panel starts hidden; the waiting panel shows until the first state arrives.
    assert.equal(body.match(/<article class="pw-panel"[^>]* hidden>/g)?.length, ids.length);
    assert.match(body, /<article class="pw-panel pw-waiting" data-pw-waiting>/);

    // The notes, escaped, backticks as <code>; a step without notes says so.
    assert.match(panel(body, "page-1"), /<h3>Notes<\/h3>/);
    assert.ok(text(panel(body, "page-1")).includes(notes.what!));
    assert.match(panel(body, "page-3"), /No notes for this step\./);
    assert.ok(text(panel(body, "page-4")).includes(notes.fix!));
    assert.ok(text(panel(body, "page-5")).includes(notes.recap!));
    assert.ok(text(panel(body, "intro")).includes(notes.what!));
    assert.ok(text(panel(body, "fix")).includes(notes.fix!));
    assert.ok(text(panel(body, "summary")).includes(notes.recap!));
    assert.match(panel(body, "page-2"), /The stage is closed\. Press G on the lesson to open it\./);

    const steps = variant.guide.slice(0, 3);
    steps.forEach((s, i) => {
      const p = text(panel(body, `attack-${i}`));
      assert.ok(p.includes(s.title), `attack-${i} caption`);
      assert.ok(p.includes(s.why.replaceAll("`", "")), `attack-${i} why`);
      assert.ok(p.includes(notes.steps![i + 1]!), `attack-${i} notes`);
      const next = i + 1 < steps.length ? steps[i + 1]!.title : null;
      if (next !== null) assert.ok(p.includes(`Next: ${next}`), `attack-${i} next`);
      else assert.match(p, /Next: The fix: /);
    });
    // `?doc=` in the first step's why is code.
    assert.match(panel(body, "attack-0"), /<code>\?doc=<\/code>/);
    assert.ok(text(panel(body, "intro")).includes(`Next: ${steps[0]!.title}`));
    assert.match(text(panel(body, "fix")), /Next: The recap/);
    // The panel's Next line has its own class; .pw-next would also style the Next button (review I1).
    assert.match(panel(body, "fix"), /<p class="pw-next-line"><span class="pw-next-label">Next:<\/span> The recap<\/p>/);
    assert.doesNotMatch(body, /<p class="pw-next"/);
    assert.match(panel(body, "summary"), /<span data-pw-next-lesson>—<\/span>/);
  } finally {
    await app.close();
  }
});

test("the presenter window leaves out an empty why: no empty paragraph for a step without one", async () => {
  const { presenterWindowView } = await import("../../presenter/src/views/presenter-window.ts");
  const real = await loadCatalog(new URL("../../content", import.meta.url).pathname, VARS);
  const v = real.flatMap((c) => c.variants).find((x) => x.meta.id === "path-traversal")!;
  const bare = { ...v, guide: v.guide.map((g) => ({ ...g, why: "" })) };
  const out = presenterWindowView(real, deps.config, { variant: bare }).__html;
  assert.doesNotMatch(out, /<p class="pw-why"><\/p>/);
  assert.doesNotMatch(panel(out, "attack-0"), /pw-why/);
});

test("the presenter window escapes a note's markup and renders its backticks as code", async () => {
  const { presenterWindowView } = await import("../../presenter/src/views/presenter-window.ts");
  const real = await loadCatalog(new URL("../../content", import.meta.url).pathname, VARS);
  const v = real.flatMap((c) => c.variants).find((x) => x.meta.id === "path-traversal")!;
  const marked = { ...v, meta: { ...v.meta, notes: { ...v.meta.notes, steps: { 1: "Say <b>this</b> & run `id`" } } } };
  const out = presenterWindowView(real, deps.config, { variant: marked }).__html;
  assert.match(out, /Say &lt;b&gt;this&lt;\/b&gt; &amp; run <code>id<\/code>/);
});

test("the presenter window: an unknown or malformed lesson is the plain 404; no lesson waits for one", async () => {
  for (const q of ["?lesson=nope", "?lesson=", "?lesson=PATH-TRAVERSAL", "?lesson=sqli-auth-bypass&lesson=x"]) {
    const { status, body } = await get(srv.base, `/presenter-window${q}`);
    assert.equal(status, 404, q);
    assert.match(body, /<h1>Not found<\/h1>/, q);
  }
  const { status, body } = await get(srv.base, "/presenter-window");
  assert.equal(status, 200);
  assert.match(body, /<section class="pw" data-presenter-window aria-labelledby="pw-title">/);
  assert.match(body, /<article class="pw-panel pw-waiting" data-pw-waiting>[\s\S]*Waiting for a lesson page…[\s\S]*Open a lesson in the other window\./);
  assert.doesNotMatch(body, /data-pw-panel=|site-nav|site-footer/);
});

test("the Agenda page offers the presenter window", async () => {
  const { body } = await get(srv.base, "/agenda");
  assert.match(body, /<a class="btn btn-quiet" href="\/presenter-window" data-agenda-presenter-window>Presenter window<\/a>/);
});
