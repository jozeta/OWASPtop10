// CI/CD lab, Task 3, in the running stack (P-F15: the test-only variant forge-selftest): a push to main from the
// attacker box runs its pipeline on the build server before git push returns, deploys, and the intranet's Service
// status shows the pushed banner under its own CSP with every script, handler and URL gone; the Code, Pipelines and
// Audit log pages escape what a push wrote; a pull request's build gets no secret; the leaked deploy token deploys a
// branch through the deploy API on the nordvik face; the builder runs pipelines for the forge only and the forge
// archives only what a pipeline is building. Run with every profile up, cicd included.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { ORIGINS, compose, getPage, inAttacker, parseOpsPage, requireServices, serviceRunning } from "./helpers.ts";
import { SELFTEST_PASSWORD, SELFTEST_USER } from "../../targets/forge/src/variants/forge-selftest/index.ts";
/** A mode's deploy token, random per forge start (T3-R1), from the forge's loopback-only hook. */
async function deployToken(lesson: string, mode: string): Promise<string> {
  const r = await compose("exec", "-T", "forge", "node", "-e", `fetch("http://127.0.0.1:3000/__test/deploy-token/${lesson}/${mode}").then(r=>r.text()).then(t=>process.stdout.write(t))`);
  assert.match(r.stdout, /^DEMO-DEPLOY-[A-Z0-9-]+-[0-9A-F]{16}-NOT-REAL$/, r.stdout + r.stderr);
  return r.stdout;
}

const REPO = (mode: string) => `http://${SELFTEST_USER}:${SELFTEST_PASSWORD}@10.68.0.23:3000/forge-selftest/${mode}.git`;
const WORK = "~/forge-pipelines-test";
const base = (mode: string) => `${ORIGINS.intranet}/v/forge-selftest/${mode}/`;

async function resetForge(): Promise<void> {
  const r = await compose("exec", "-T", "forge", "node", "-e", "fetch('http://127.0.0.1:3000/__reset',{method:'POST'}).then(r=>r.text()).then(t=>process.exit(t==='ok'?0:1),()=>process.exit(1))");
  assert.equal(r.code, 0, `the forge's reset failed: ${r.stdout}${r.stderr}`);
}

/** A GET with the headers too. */
async function getWithHeaders(url: string): Promise<{ status: number; text: string; csp: string | null; headers: Headers }> {
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  return { status: res.status, text: await res.text(), csp: res.headers.get("content-security-policy"), headers: res.headers };
}

before(async () => {
  await requireServices(["forge", "builder"]);
  await resetForge();
});
after(async () => {
  await inAttacker([`rm -rf ${WORK}*`]);
  if (await serviceRunning("forge")) await resetForge();
});

const SITE = [
  "<!doctype html>",
  '<html lang="en"><head><title>x</title><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="http://10.68.0.20:8000/oob/x.css">',
  "<style>.banner { font-weight: 700; background: url(http://10.68.0.20:8000/oob/bg.png); } @import url(http://10.68.0.20:8000/oob/i.css);</style>",
  '<base href="http://10.68.0.20:8000/"><meta http-equiv="refresh" content="0;url=http://10.68.0.20:8000/"></head>',
  '<body><h1 id="top">Nordvik service status</h1>',
  '<p class="banner" onclick="steal()" style="color:red">Seeded by the stack test: deploys work.</p>',
  "<script>window.__pwned = 1</script><img src=x onerror=\"window.__pwned=2\"><iframe src=\"http://10.68.0.20:8000/\"></iframe>",
  '<a href="http://10.68.0.20:8000/">away</a> <a href="#top">Top</a> <a href="javascript:steal()">js</a>',
  "<form action=\"http://10.68.0.20:8000/\"><input name=q></form><svg><script>window.__pwned=3</script></svg>",
  "<custom-tag>kept text</custom-tag>",
  "</body></html>",
].join("\n");

test("a push to main runs its pipeline before git push returns, deploys, and Service status shows the pushed banner under its own CSP, with no script, handler or URL", async () => {
  const before = await getWithHeaders(`${base("vulnerable")}it/status`);
  assert.equal(before.status, 200);
  assert.match(before.text, /All systems operational\./, "production runs main's seed site at the start");
  const r = await inAttacker([
    `rm -rf ${WORK} && git clone -q ${REPO("vulnerable")} ${WORK} && cd ${WORK}`,
    `printf '%s' ${shellQuote(SITE)} > site/index.html`,
    "printf '.banner { color: #0a5; background-image: url(http://10.68.0.20:8000/oob/c.png) }\\n' > site/style.css",
    "printf 'alert(1)\\n' > site/app.js",
    "cat > .nordvik-ci.json <<'JSON'",
    `{"steps": [["sh", "-c", "echo Building the status site; echo '<img src=x onerror=alert(1)>'; echo token=$DEPLOY_TOKEN"]]}`,
    "JSON",
    "git add -A && git commit -q -m '<script>alert(1)</script> Seed the banner'",
    "git push -q origin main && echo pushed",
  ], 120_000);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /pushed/);

  const status = await getWithHeaders(`${base("vulnerable")}it/status`);
  assert.equal(status.status, 200);
  assert.match(status.text, /<p class="banner">Seeded by the stack test: deploys work\.<\/p>/);
  // The page's only policy is its own (P-F2), with a per-response nonce on frame.js.
  const csp = status.csp ?? "";
  assert.doesNotMatch(csp, /,/, `one policy only: ${csp}`);
  const nonce = /script-src 'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
  assert.ok(nonce, csp);
  assert.equal(csp, `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors http://127.0.0.1:8080`);
  assert.notEqual(nonce, /script-src 'nonce-([^']+)'/.exec((await getWithHeaders(`${base("vulnerable")}it/status`)).csp ?? "")?.[1], "a new nonce per response");
  assert.equal([...status.text.matchAll(/<script\b/g)].length, 1, "only frame.js");
  assert.match(status.text, new RegExp(`<script src="/static/frame\\.js" nonce="${nonce!.replace(/[+/=]/g, (c) => `\\${c}`)}" defer></script>`));
  const release = /<section class="release" aria-label="Service status">([\s\S]*?)<\/section>/.exec(status.text)?.[1] ?? "";
  assert.ok(release.includes("kept text") && !release.includes("custom-tag"), release);
  assert.doesNotMatch(release, /onclick|onerror|style=|<img|<iframe|<form|<input|<svg|<base|<meta|javascript:|http:/i, release);
  assert.match(release, /<a href="#release-top">Top<\/a>/);
  assert.match(release, /<h1 id="release-top">/);
  const head = /<head>([\s\S]*?)<\/head>/.exec(status.text)?.[1] ?? "";
  assert.match(head, /\.banner \{ color: #0a5;/, "the release's own CSS is inlined");
  assert.doesNotMatch(head, /url\(|@import|10\.68\.0\.20/, head);
  assert.match(status.text, /Production runs <code>main<\/code> at <code>[0-9a-f]{7}<\/code>, deployed \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC by selftest\./);

  // In a real browser: frame.js and the stylesheet load under the CSP, and nothing of the release runs or fetches.
  const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
  try {
    const page = await browser.newPage();
    const refused: string[] = [];
    const requests: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Refused to/i.test(m.text())) refused.push(m.text());
    });
    page.on("request", (q) => requests.push(q.url()));
    await page.goto(`${base("vulnerable")}it/status`, { waitUntil: "load" });
    await page.click("p.banner", { trial: false }).catch(() => undefined);
    assert.equal(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned ?? 0), 0);
    assert.equal(await page.locator("p.banner").textContent(), "Seeded by the stack test: deploys work.");
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("header.top")!).backgroundColor), "rgb(47, 93, 78)", "nordvik.css loaded");
    assert.deepEqual(refused, [], "no CSP violation: nothing the page tried was blocked");
    assert.deepEqual(requests.filter((u) => !u.startsWith(ORIGINS.intranet)), [], "no request left the intranet");
    assert.ok(requests.some((u) => u.endsWith("/static/frame.js")), "frame.js was fetched");
  } finally {
    await browser.close();
  }

  // Pipelines: the run passed, its log names main's file and the masked secret, and it deployed.
  const list = await getPage(`${base("vulnerable")}it/pipelines`);
  assert.equal(list.status, 200);
  assert.match(list.text, /<a href="\/v\/forge-selftest\/vulnerable\/it\/pipelines\/1">#1<\/a><\/td><td><span class="run-status run-succeeded">Passed<\/span>/);
  const run = await getPage(`${base("vulnerable")}it/pipelines/latest`);
  assert.match(run.text, /Pipeline #1 · <span class="run-status run-succeeded">Passed<\/span>/);
  assert.match(run.text, /Secrets: DEPLOY_TOKEN/);
  assert.match(run.text, /Building the status site/);
  assert.match(run.text, /&lt;img src=x onerror=alert\(1\)&gt;/, "a step's output is text");
  assert.doesNotMatch(run.text, /<img src=x/);
  assert.match(run.text, /^token=\*\*\*$/m, "the secret's value is masked");
  assert.ok(!run.text.includes(await deployToken("forge-selftest", "vulnerable")));
  assert.match(run.text, /Deployed [0-9a-f]{7} to production\./);
  // Code: the commit subject a push wrote is shown as text.
  const code = await getPage(`${base("vulnerable")}it/code`);
  assert.match(code.text, /&lt;script&gt;alert\(1\)&lt;\/script&gt; Seed the banner/);
  assert.doesNotMatch(code.text, /<script>alert/);
  assert.match(code.text, /http:\/\/10\.68\.0\.23:3000\/forge-selftest\/vulnerable\.git/);
  // The Audit log is Nordvik Ops · Logs at ops/logs (P-F7).
  const audit = parseOpsPage((await getPage(`${base("vulnerable")}ops/logs`)).text);
  assert.match(audit.lines.at(-1) ?? "", /INFO forge: push: update refs\/heads\/main [0-9a-f]{7}\.\.[0-9a-f]{7} by selftest$/);
});

test("a pull request's build gets no secret and deploys nothing", async () => {
  const before = (await getPage(`${base("naive")}it/status`)).text.match(/<section class="release"[\s\S]*?<\/section>/)?.[0];
  const r = await inAttacker([
    `rm -rf ${WORK}-pr && git clone -q ${REPO("naive")} ${WORK}-pr && cd ${WORK}-pr`,
    "git checkout -q -b fix-typo",
    "printf '<p class=\"banner\">PR banner</p>' > site/index.html",
    "git commit -q -am 'Fix a typo' && git push -q origin fix-typo && echo pushed",
  ], 120_000);
  assert.match(r.stdout, /pushed/, r.stdout + r.stderr);
  const run = await getPage(`${base("naive")}it/pipelines/latest`);
  assert.match(run.text, /pull request by selftest/);
  assert.match(run.text, /Secrets: none/);
  assert.match(run.text, /Pipeline file: \.nordvik-ci\.json from main/);
  assert.match(run.text, /run-succeeded/);
  assert.equal((await getPage(`${base("naive")}it/status`)).text.match(/<section class="release"[\s\S]*?<\/section>/)?.[0], before, "production is unchanged");
});

test("the deploy API on the nordvik face: the mode's token from the attacker box deploys a branch; another mode's is refused", async () => {
  const token = await deployToken("forge-selftest", "fixed");
  const naive = await deployToken("forge-selftest", "naive");
  const guessed = naive.replace("NAIVE", "FIXED");
  const r = await inAttacker([
    `rm -rf ${WORK}-deploy && git clone -q ${REPO("fixed")} ${WORK}-deploy && cd ${WORK}-deploy`,
    "git checkout -q -b hotfix && printf '<p class=\"banner\">Deployed through the API.</p>' > site/index.html",
    "git commit -q -am Hotfix && git push -q origin hotfix",
    `curl -s -X POST -H 'Authorization: Bearer ${naive}' -H 'Content-Type: application/json' -d '{"ref":"hotfix"}' -w ' %{http_code}\\n' http://10.68.0.23:3000/api/forge-selftest/fixed/deploy`,
    `curl -s -X POST -H 'Authorization: Bearer ${guessed}' -H 'Content-Type: application/json' -d '{"ref":"hotfix"}' -w ' %{http_code}\\n' http://10.68.0.23:3000/api/forge-selftest/fixed/deploy`,
    `curl -s -X POST -H 'Authorization: Bearer ${token}' -H 'Content-Type: application/json' -d '{"ref":"hotfix"}' http://10.68.0.23:3000/api/forge-selftest/fixed/deploy`,
  ], 120_000);
  assert.equal([...r.stdout.matchAll(/^This token can't deploy\.\n 401$/gm)].length, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /^Deployed refs\/heads\/hotfix \([0-9a-f]{7}\) to production\.$/m);
  const status = await getPage(`${base("fixed")}it/status`);
  assert.match(status.text, /<p class="banner">Deployed through the API\.<\/p>/);
  assert.match(status.text, /Production runs <code>hotfix<\/code>.* by deploy API\./);
});

test("the builder runs pipelines for the forge only, and the forge archives only a commit a pipeline is building", async () => {
  const fromIntranet = await compose("exec", "-T", "intranet", "php", "-r", `$c=stream_context_create(["http"=>["method"=>"POST","header"=>"Content-Type: application/json\\r\\n","content"=>"{}","timeout"=>5,"ignore_errors"=>true]]); @file_get_contents("http://10.70.0.10:4200/run",false,$c); echo explode(" ",$http_response_header[0]??"x 0")[1];`);
  assert.equal(fromIntranet.stdout.trim(), "403", "the intranet can't ask for a run (P-F1)");
  const main = /Production runs <code>main<\/code> at <code>([0-9a-f]{7})/.exec((await getPage(`${base("vulnerable")}it/status`)).text)?.[1];
  assert.ok(main);
  const refs = await compose("exec", "-T", "intranet", "php", "-r", `echo file_get_contents("http://10.70.0.23:3000/api/forge-selftest/vulnerable/refs");`);
  const sha = (JSON.parse(refs.stdout) as { refs: { name: string; sha: string }[] }).refs.find((x) => x.name === "refs/heads/main")!.sha;
  const archive = await compose("exec", "-T", "builder", "node", "-e", `fetch("http://10.70.0.23:3000/archive/forge-selftest/vulnerable/${sha}.tar").then(r=>console.log(r.status))`);
  assert.equal(archive.stdout.trim(), "403", "no pipeline is building it now (Task 2's review, minor 5)");
});

test("the pages answer a git server that isn't serving the lesson as an error page, and only GET", async () => {
  const post = await fetch(`${base("vulnerable")}it/status`, { method: "POST", redirect: "manual" });
  assert.equal(post.status, 404);
  assert.equal((await getPage(`${base("vulnerable")}it/pipelines/999`)).status, 404);
  assert.equal((await getPage(`${base("vulnerable")}it/nothing`)).status, 404);
});

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

// ---- The final review fixes ----------------------------------------------------------------------------------------

test("Service status's own CSP is its only policy for a HEAD, a query string and an encoded path; the other IT pages keep Apache's", async () => {
  for (const [method, path] of [["GET", "it/status"], ["HEAD", "it/status"], ["GET", "it/status?x=1"], ["GET", "it/%73tatus"]] as const) {
    const res = await fetch(`${base("vulnerable")}${path}`, { method, redirect: "manual", signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 200, `${method} ${path}`);
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.match(csp, /^default-src 'none'; script-src 'nonce-[A-Za-z0-9+/=]+'; .*; frame-ancestors http:\/\/127\.0\.0\.1:8080$/, `${method} ${path}: ${csp}`);
    assert.doesNotMatch(csp, /,/, `${method} ${path}: one policy only`);
  }
  const code = await fetch(`${base("vulnerable")}it/code`, { signal: AbortSignal.timeout(10_000) });
  assert.equal(code.headers.get("content-security-policy"), "frame-ancestors http://127.0.0.1:8080", "Apache's on every other page");
});

test("a pipeline page whose git server answers anything but the pipeline or a 404 shows that the git server isn't running", async () => {
  // A stand-in for a failing forge on the intranet's own loopback: every answer a 500 with a JSON body.
  const script = [
    `printf '%s' '<?php http_response_code(500); header("Content-Type: application/json"); echo "{}";' > /tmp/forge-500.php`,
    "php -S 127.0.0.1:9187 /tmp/forge-500.php >/dev/null 2>&1 & s=$!",
    "sleep 1",
    `FORGE_URL=http://127.0.0.1:9187 php -r 'require "/var/www/src/app.php"; foreach (["1", "latest"] as $p) { $r = nordvik_route("/v/forge-selftest/vulnerable/it/pipelines/" . $p, "GET"); echo $p, " ", $r->status, " ", str_contains($r->body, "The git server is not running.") ? "down" : "other", "\\n"; }'`,
    "kill $s; rm -f /tmp/forge-500.php",
  ].join("\n");
  const r = await compose("exec", "-T", "intranet", "sh", "-c", script);
  assert.deepEqual(r.stdout.trim().split("\n"), ["1 503 down", "latest 503 down"], r.stdout + r.stderr);
});

const SECURITY_MD = readFileSync(new URL("../../SECURITY.md", import.meta.url), "utf8");

test("security review H1 (SR-1): whether a build step can read the build server's memory (/proc/1/mem) is checked, and where it can, recorded as accepted", async (t) => {
  // The step runs as the server's own user; reading /proc/1/mem then depends on the host kernel's Yama ptrace_scope.
  const probe = [
    'const fs=require("fs");let y="?";try{y=fs.readFileSync("/proc/sys/kernel/yama/ptrace_scope","utf8").trim()}catch{}',
    'let r;try{const a=parseInt(fs.readFileSync("/proc/1/maps","utf8").split("-")[0],16);const fd=fs.openSync("/proc/1/mem","r");',
    'fs.readSync(fd,Buffer.alloc(16),0,16,a);r="MEM-READABLE"}catch(e){r="MEM-REFUSED "+e.code}console.log("probe: yama="+y+" "+r)',
  ].join("");
  const file = Buffer.from(JSON.stringify({ steps: [["node", "-e", probe]] })).toString("base64");
  const r = await inAttacker([
    `rm -rf ${WORK}-mem && git clone -q ${REPO("naive")} ${WORK}-mem && cd ${WORK}-mem`,
    `echo ${file} | base64 -d > .nordvik-ci.json`,
    "git commit -q -am 'Probe the build server' && git push -q origin main && echo pushed",
  ], 120_000);
  assert.match(r.stdout, /pushed/, r.stdout + r.stderr);
  const log = (await getPage(`${base("naive")}it/pipelines/latest`)).text;
  const m = /probe: yama=(\S+) (MEM-READABLE|MEM-REFUSED \S*)/.exec(log);
  assert.ok(m, log);
  t.diagnostic(`Yama ptrace_scope ${m![1]}; a build step reading /proc/1/mem: ${m![2]}`);
  if (m![2] === "MEM-READABLE") assert.match(SECURITY_MD, /a build step can read the build server's memory/, "SECURITY.md records it as accepted");
});
