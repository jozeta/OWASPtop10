// The A05 Fixed matrix (Task 12): every Fixed mode gets its own lesson's Vulnerable and Naive payloads, read from the
// lesson's fences (with the mode word swapped to `fixed`), and answers each with the lesson's Fixed refusal while its
// legitimate use still works (Review Focus 1). Then one sweep over every A05 Fixed base: ffuf with the leftovers
// wordlist finds nothing, and no answer (pages, APIs, redirects, 404s, refusals and errors, each asked with the
// collector's Origin) leaks a setting, a fake secret, a stack frame, a container path, the switch-user strip or a
// bucket listing, echoes the collector's origin, lets the collector frame an HTML page (or any shop or portal answer),
// or names its framework in X-Powered-By.
import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, a05Base, closeTraceCursors, compose, demoFence, demoFences, inAttacker, portalSql, resetA05Intranet, resetA05Portal, restoreShopUsers } from "./helpers.ts";

const started = Date.now();
after(() => console.log(`# a05 fixed matrix: ${((Date.now() - started) / 1000).toFixed(1)} s`));
beforeEach(async () => {
  await resetA05Portal();
  await resetA05Intranet();
  await restoreShopUsers();
});
afterEach(closeTraceCursors);

const LESSONS = {
  "default-credentials": "A05/default-credentials/print-server.md",
  "verbose-errors": "A05/error-handling/debug-error-page.md",
  "debug-switch-user": "A05/debug-features/switch-user.md",
  "exposed-git": "A05/exposed-files/git-folder.md",
  "xxe-file-read": "A05/xxe/invoice-import.md",
  "public-bucket": "A05/cloud-storage/public-bucket.md",
  "cors-reflect-origin": "A05/cors/reflected-origin.md",
  clickjacking: "A05/clickjacking/hidden-frame.md",
} as const;
type Id = keyof typeof LESSONS;
const IDS = Object.keys(LESSONS) as Id[];
const fixed = (id: Id) => a05Base(id, "fixed");
/** A Vulnerable or Naive fence, aimed at Fixed: every whole-word mode name becomes `fixed`. */
const toFixed = (fence: string) => fence.replace(/\b(vulnerable|naive)\b/g, "fixed");
/** The Demo's fences of one kind in the Vulnerable and Naive parts (the Fixed part's are the same, aimed at Fixed). */
async function attackFences(id: Id, where: string): Promise<string[]> {
  const all = await demoFences(LESSONS[id], where);
  return [...new Set(all)];
}

const COLLECTOR = new URL(ORIGINS.collector).origin;
const SHOP_BASE = `${new URL(ORIGINS.shop).origin}/`;
const PORTAL_BASE = `${new URL(ORIGINS.portal).origin}/`;
const PRESENTER = new URL(ORIGINS.presenter).origin;
const SECRETS = {
  anna: "midsommar-pole-7", // secret-scan:allow
  erik: "lingonberry-2021", // secret-scan:allow
  shopAdmin: "nordvik-admin-demo-only", // secret-scan:allow
  henrik: "Lyktgubbe-Skrivare-77", // secret-scan:allow
  handbookNew: "Kvällssol-Handbok-22", // secret-scan:allow
};

interface Answer {
  status: number;
  headers: Headers;
  text: string;
  location: string;
  cookies: string[];
}
const answers: { what: string; a: Answer }[] = [];

/**
 * One request to a target through the gateway, with the collector's Origin (as the attacker's page would send it),
 * redirects not followed. Every answer is kept for the sweep's checks.
 */
async function call(url: string, opts: { method?: string; cookie?: string; form?: Record<string, string>; body?: string; type?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  const headers: Record<string, string> = { origin: COLLECTOR, ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.headers ?? {}) };
  let body: string | undefined;
  if (opts.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(opts.form).toString();
  } else if (opts.body !== undefined) {
    headers["content-type"] = opts.type ?? "application/x-www-form-urlencoded";
    body = opts.body;
  }
  const r = await fetch(url, { method: opts.method ?? (body === undefined ? "GET" : "POST"), redirect: "manual", headers, body, signal: AbortSignal.timeout(15_000) });
  const a: Answer = { status: r.status, headers: r.headers, text: await r.text(), location: r.headers.get("location") ?? "", cookies: r.headers.getSetCookie() };
  answers.push({ what: `${opts.method ?? (body === undefined ? "GET" : "POST")} ${url}`, a });
  return a;
}
const cookieNamed = (a: Answer, name: string): string => {
  const pair = a.cookies.map((c) => c.split(";")[0]!).filter((c) => c.startsWith(`${name}=`)).at(-1);
  assert.ok(pair, `a ${name} cookie: ${a.cookies.join(" | ")}`);
  return pair;
};

/** The sweep's checks on one answer (see the header comment). */
function clean(a: Answer, what: string): void {
  for (const leak of ["REPORTS_DATABASE_URL", "DEMO-", "/app/targets/", "Switch user: on", "ListBucketResult"]) assert.ok(!a.text.includes(leak), `${what}: ${leak} in the answer`);
  assert.doesNotMatch(a.text, /\n\s+at /, `${what}: a stack frame`);
  const acao = a.headers.get("access-control-allow-origin");
  assert.ok(acao !== COLLECTOR && acao !== "*", `${what}: Access-Control-Allow-Origin ${acao}`);
  assert.equal(a.headers.get("x-powered-by"), null, `${what}: X-Powered-By`);
  // The shop and the portal set frame-ancestors on every answer (pages, APIs, redirects, 404s, errors); the intranet
  // (Apache) on every HTML answer.
  const node = what.includes(SHOP_BASE) || what.includes(PORTAL_BASE);
  if (node || /^text\/html/i.test(a.headers.get("content-type") ?? "")) {
    const csp = a.headers.get("content-security-policy") ?? "";
    const directive = csp.split(";").map((d) => d.trim()).find((d) => d.toLowerCase().startsWith("frame-ancestors "));
    assert.ok(directive, `${what} (${a.status}): an answer with no frame-ancestors (${csp || "no CSP"})`);
    const sources = directive.split(/\s+/).slice(1);
    for (const s of sources) assert.ok(s === PRESENTER || s === "'self'" || s === "'none'", `${what}: frame-ancestors allows ${s}`);
  }
}

/** A terminal fence in the attacker box, 10 s bound (R23): its output and exit code. */
async function terminal(line: string): Promise<{ exit: number; out: string }> {
  const r = await inAttacker([`${line} 2>&1; echo "EXIT=$?"`], 10_000);
  const m = /EXIT=(\d+)\s*$/.exec(r.stdout);
  assert.ok(m, `no exit code from: ${line}\n${r.stdout}${r.stderr}`);
  return { exit: Number(m[1]), out: r.stdout.slice(0, m.index) };
}

// --- each Fixed against its own lesson ---------------------------------------------------------------------

test("default-credentials: both factory accounts from the guide are refused; Henrik signs in and reads the queue", async () => {
  const fences = await demoFences(LESSONS["default-credentials"], "victim");
  const pairs = new Set<string>();
  for (let i = 0; i + 1 < fences.length; i += 2) pairs.add(`${fences[i]}\n${fences[i + 1]}`);
  assert.deepEqual([...pairs], ["admin\nadmin", "service\nfjordprint"], "the lesson's sign-ins");
  for (const pair of pairs) {
    const [account, secret] = pair.split("\n") as [string, string];
    const r = await call(`${fixed("default-credentials")}login`, { form: { account, secret } });
    assert.equal(r.status, 200, `${account}: ${r.text.slice(0, 200)}`);
    assert.ok(r.text.includes('<p class="alert" role="alert">Wrong account name or password.</p>'), account);
    assert.equal(r.cookies.filter((c) => c.startsWith("FJORDPRINT=")).length, 0, `${account}: no session`);
  }
  for (const link of await attackFences("default-credentials", "victim-link")) {
    const r = await call(`${fixed("default-credentials")}${link}`);
    assert.doesNotMatch(r.text, /Payslip November 2021|98 500 SEK/, `${link} without a session`);
  }
  const henrik = await call(`${fixed("default-credentials")}login`, { form: { account: "henrik.dahl", secret: SECRETS.henrik } });
  assert.equal(henrik.status, 303);
  const queue = await call(`${fixed("default-credentials")}queue`, { cookie: cookieNamed(henrik, "FJORDPRINT") });
  assert.equal(queue.status, 200);
  assert.match(queue.text, /Signed in as <strong>henrik\.dahl<\/strong> \(Administrator\)/);
});

test("verbose-errors: the lesson's bad dates on the page and the API are generic with a reference; from=2021-10-01 lists NV-2021-0159", async () => {
  const signIn = await call(`${fixed("verbose-errors")}login`, { form: { customer: "anna.berg", secret: SECRETS.anna } });
  assert.equal(signIn.status, 303);
  const cookie = cookieNamed(signIn, "nordvik_portal_session");
  const links = await attackFences("verbose-errors", "victim-link");
  const bad = links.filter((l) => l.includes("last-week"));
  assert.deepEqual(bad.sort(), ["api/invoices/search?from=last-week", "invoices/search?from=last-week"]);
  for (const link of bad) {
    const r = await call(`${fixed("verbose-errors")}${link}`, { cookie });
    assert.equal(r.status, 500, link);
    if (link.startsWith("api/")) assert.deepEqual(Object.keys(JSON.parse(r.text) as object), ["error", "reference"], link);
    else assert.match(r.text, /<h1>Something went wrong<\/h1>[\s\S]*Reference: <code>[0-9a-f]{8}<\/code>/, link);
    for (const leak of ["postgresql://", "invalid input syntax", "SELECT ", "NODE_ENV"]) assert.ok(!r.text.includes(leak), `${link}: ${leak}`);
  }
  const good = await call(`${fixed("verbose-errors")}invoices/search?from=2021-10-01`, { cookie });
  assert.equal(good.status, 200);
  assert.match(good.text, /NV-2021-0159/);
});

test("debug-switch-user: the profiler is the shop's 404 and the switch means nothing; Anna stays Anna and the admin stays the admin", async () => {
  const shop = async (user: string, secret: string) => cookieNamed(await call(`${fixed("debug-switch-user")}login`, { form: { customer: user, secret } }), "nordvik_session");
  const anna = await shop("anna.berg", SECRETS.anna);
  const admin = await shop("admin", SECRETS.shopAdmin);
  const links = await attackFences("debug-switch-user", "victim-link");
  assert.deepEqual(links, ["_debug/", "account?_switch_user=admin"]);
  for (const [who, cookie] of [["Anna", anna], ["nobody", undefined]] as const) {
    // The profiler's address: the shop's 404, the same answer as any address it does not have.
    const debug = await call(`${fixed("debug-switch-user")}_debug/`, { cookie });
    const nowhere = await call(`${fixed("debug-switch-user")}nowhere/`, { cookie });
    assert.deepEqual([debug.status, debug.text], [404, "Not found"], `_debug/ as ${who}`);
    assert.deepEqual([debug.status, debug.text], [nowhere.status, nowhere.text], `_debug/ as ${who}: as any unknown address`);
    // The switch: the same answer as the page without it.
    const sw = await call(`${fixed("debug-switch-user")}account?_switch_user=admin`, { cookie });
    const plain = await call(`${fixed("debug-switch-user")}account`, { cookie });
    assert.deepEqual([sw.status, sw.location, sw.text], [plain.status, plain.location, plain.text], `the switch as ${who}`);
    for (const r of [debug, sw]) assert.deepEqual(r.cookies, [], `as ${who}: no new session`);
  }
  assert.match((await call(`${fixed("debug-switch-user")}account`, { cookie: anna })).text, /<h1>Welcome back, anna\.berg<\/h1>/);
  assert.equal((await call(`${fixed("debug-switch-user")}admin`, { cookie: anna })).location, "/v/debug-switch-user/fixed/account", "Anna is no admin");
  // Fixed has no switching at all (Task 6's ruling), so the legitimate use is the admin's own back office.
  assert.match((await call(`${fixed("debug-switch-user")}admin`, { cookie: admin })).text, /<span class="greeting">Welcome back, admin<\/span>/);
});

test("exposed-git: the lesson's ffuf, git-dumper and archive fences find nothing on Fixed; the old password is refused; index.php and the new password work", { timeout: 60_000 }, async () => {
  const fences = await attackFences("exposed-git", "attacker-terminal");
  const ffuf = fences.filter((f) => f.startsWith("ffuf "));
  assert.ok(ffuf.length >= 2, "the lesson's ffuf fences");
  for (const f of ffuf) {
    const r = await terminal(toFixed(f));
    assert.equal(r.exit, 0, r.out);
    assert.equal(r.out.trim(), "", `${toFixed(f)}: no hits`);
  }
  const dumper = toFixed(await demoFence(LESSONS["exposed-git"], "attacker-terminal", "git-dumper"));
  assert.match(dumper, /~\/handbook-fixed$/, dumper);
  await terminal(dumper);
  const naiveArchive = toFixed(await demoFence(LESSONS["exposed-git"], "attacker-terminal", "handbook-backup.tar.gz"));
  assert.match(naiveArchive, /-C ~\/fixed$/, naiveArchive);
  await terminal("rm -rf ~/fixed/handbook");
  await terminal(naiveArchive);
  // Nothing was dumped or unpacked, so the history checks below are not vacuous: there is no repository to read.
  const left = await terminal("find ~/handbook-fixed ~/fixed -type f 2>/dev/null | wc -l");
  assert.equal(left.out.trim(), "0", `git-dumper and the archive left no file: ${left.out}`);
  for (const log of fences.filter((f) => f.startsWith("git ")).map(toFixed)) {
    const r = await terminal(log);
    assert.notEqual(r.exit, 0, `${log}: there is no repository`);
    assert.match(r.out, /not a git repository|cannot change to/i, `${log}: ${r.out}`);
    assert.doesNotMatch(r.out, /admin_password|Midnattsol/, `${log}: no history`);
  }
  for (const path of [".git/", ".git/HEAD", ".git/config", "handbook-backup.tar.gz"]) {
    const r = await call(`${fixed("exposed-git")}${path}`);
    assert.equal(r.status, 404, path);
    assert.doesNotMatch(r.text, /ref: refs\/heads\/main|repositoryformatversion|Index of/, path);
  }
  const victim = await demoFences(LESSONS["exposed-git"], "victim");
  const oldSecret = victim.find((v) => v !== "handbook")!;
  const refused = await call(`${fixed("exposed-git")}admin/`, { form: { editor: "handbook", secret: oldSecret } });
  assert.equal(refused.status, 200);
  assert.ok(refused.text.includes('<p class="alert" role="alert">Wrong editor name or password.</p>'));
  assert.equal(refused.cookies.filter((c) => c.startsWith("HANDBOOK=")).length, 0);
  assert.equal((await call(`${fixed("exposed-git")}index.php`)).status, 200);
  const editor = await call(`${fixed("exposed-git")}admin/`, { form: { editor: "handbook", secret: SECRETS.handbookNew } });
  assert.equal(editor.status, 303);
  assert.match((await call(`${fixed("exposed-git")}admin/`, { cookie: cookieNamed(editor, "HANDBOOK") })).text, /<h1>Handbook admin<\/h1>/);
});

test("xxe-file-read: every Vulnerable and Naive invoice is refused with the DOCTYPE message; a plain invoice previews 12 450", async () => {
  const fences = await attackFences("xxe-file-read", "victim");
  const attacks = fences.filter((f) => f.includes("<!DOCTYPE"));
  assert.equal(attacks.length, 3, "file:///etc/passwd, file:// and the bare path");
  for (const xml of attacks) {
    const r = await call(`${fixed("xxe-file-read")}finance/import`, { form: { xml } });
    assert.equal(r.status, 400, xml);
    assert.ok(r.text.includes('<p class="alert" role="alert">Invoices with a DOCTYPE are not accepted.</p>'), xml);
    assert.doesNotMatch(r.text, /root:x:0:0:|nordvik-payments|<table class="invoice-preview">/, xml);
  }
  const legit = fences.find((f) => !f.includes("<!DOCTYPE"))!;
  const r = await call(`${fixed("xxe-file-read")}finance/import`, { form: { xml: legit } });
  assert.equal(r.status, 200);
  assert.match(r.text, /<td>Fjällgear AB<\/td><td>FG-2021-1188<\/td><td class="amount">12 450<\/td>/);
});

test("public-bucket: the lesson's curl and aws listings and the label are AccessDenied on Fixed; wool-blanket.svg loads", { timeout: 60_000 }, async () => {
  for (const f of await attackFences("public-bucket", "attacker-terminal")) {
    const r = await terminal(toFixed(f));
    assert.match(r.out, /AccessDenied/, `${toFixed(f)}: ${r.out}`);
    assert.doesNotMatch(r.out, /ListBucketResult|order-104/, toFixed(f));
  }
  for (const link of await attackFences("public-bucket", "victim-link")) {
    const r = await call(`${fixed("public-bucket")}${link}`);
    assert.equal(r.status, 403, link);
    assert.match(r.text, /<Code>AccessDenied<\/Code>/, link);
    assert.doesNotMatch(r.text, /Erik Lund|Kungsgatan/, link);
  }
  const product = await call(`${fixed("public-bucket")}assets/products/wool-blanket.svg`);
  assert.equal(product.status, 200);
  assert.equal(product.headers.get("content-type"), "image/svg+xml");
});

test("cors-reflect-origin: the copied (preflighted) and the simple request from the collector get no CORS answer; the partner's origin does", async () => {
  const pages = await attackFences("cors-reflect-origin", "attacker-web");
  assert.deepEqual(pages.filter((p) => p.startsWith("csrf/")).sort(), ["csrf/cors-account", "csrf/cors-account-simple"]);
  const signIn = await call(`${fixed("cors-reflect-origin")}login`, { form: { customer: "erik.lund", secret: SECRETS.erik } });
  const cookie = cookieNamed(signIn, "nordvik_portal_session");
  const url = `${fixed("cors-reflect-origin")}api/account`;
  // csrf/cors-account: the preflight, then the GET with X-Requested-With; csrf/cors-account-simple: the GET alone.
  const pre = await call(url, { method: "OPTIONS", headers: { "access-control-request-method": "GET", "access-control-request-headers": "x-requested-with" } });
  assert.equal(pre.headers.get("access-control-allow-origin"), null);
  for (const extra of [{ "x-requested-with": "XMLHttpRequest" }, {}] as Record<string, string>[]) {
    const r = await call(url, { cookie, headers: extra });
    assert.equal(r.headers.get("access-control-allow-origin"), null, JSON.stringify(extra));
    assert.equal(r.headers.get("access-control-allow-credentials"), null);
  }
  const partner = await call(url, { cookie, headers: { origin: "https://partners.nordvik.example" } });
  assert.equal(partner.headers.get("access-control-allow-origin"), "https://partners.nordvik.example");
  assert.equal(partner.headers.get("vary"), "Origin");
  assert.match(partner.text, /SE00 1111 2222 3333 4444 5555/);
});

/** Has the victim bot play a prize page, POSTed from the presenter's nordvik address (the only one it accepts). */
async function play(path: string): Promise<string[]> {
  const body = JSON.stringify({ action: "erik-plays-attacker-game", path, variant: "clickjacking", mode: "fixed" });
  const r = await compose(
    "exec", "-T", "presenter", "node", "-e",
    `fetch("http://10.68.0.14:7002/run",{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(body)},signal:AbortSignal.timeout(40000)}).then(async r=>{console.log("STATUS "+r.status);console.log(await r.text())},e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`,
  );
  assert.match(r.stdout, /^STATUS 200$/m, r.stdout + r.stderr);
  return (JSON.parse(r.stdout.split("\n").slice(1).join("\n")) as { log: string[] }).log;
}

test("clickjacking: both games are Chromium's error page and nothing is shared; the presenter may still frame every page; Erik's own Accept works", { timeout: 150_000 }, async () => {
  const games = (await attackFences("clickjacking", "victim-bot")).map((f) => f.split(" ")[1]!);
  assert.deepEqual(games, ["csrf/prize", "csrf/prize-overview"]);
  for (const game of games) assert.equal((await play(game)).at(-1), "frame: chrome-error://chromewebdata/", game);
  assert.equal((await portalSql("SELECT status FROM a05_share_requests WHERE scope = 'clickjacking/fixed'")).trim(), "pending");
  assert.equal((await portalSql("SELECT count(*) FROM a05_delegates WHERE scope = 'clickjacking/fixed'")).trim(), "0");
  const signIn = await call(`${fixed("clickjacking")}login`, { form: { customer: "erik.lund", secret: SECRETS.erik } });
  const cookie = cookieNamed(signIn, "nordvik_portal_session");
  for (const page of ["account/sharing/requests", "overview"]) {
    assert.equal((await call(`${fixed("clickjacking")}${page}`, { cookie })).headers.get("content-security-policy"), `frame-ancestors ${PRESENTER}`, page);
  }
  const requests = await call(`${fixed("clickjacking")}account/sharing/requests`, { cookie });
  const m = /action="\/v\/clickjacking\/fixed\/account\/sharing\/requests\/(\d+)\/accept" autocomplete="off">\s*<input type="hidden" name="csrf" value="([0-9a-f]{64})">/.exec(requests.text);
  assert.ok(m, "the Accept form");
  const ok = await call(`${fixed("clickjacking")}account/sharing/requests/${m[1]}/accept`, { cookie, form: { csrf: m[2]! }, headers: { origin: ORIGINS.portal } });
  assert.equal(ok.status, 303);
  assert.equal((await portalSql("SELECT status FROM a05_share_requests WHERE scope = 'clickjacking/fixed'")).trim(), "accepted");
});

// --- the sweep ------------------------------------------------------------------------------------------------

const NORDVIK: Record<"shop" | "portal" | "intranet", string> = { shop: "http://10.68.0.11:3000", portal: "http://10.68.0.12:3000", intranet: "http://intranet:8080" };
const TARGET: Record<Id, keyof typeof NORDVIK> = {
  "default-credentials": "intranet",
  "verbose-errors": "portal",
  "debug-switch-user": "shop",
  "exposed-git": "intranet",
  "xxe-file-read": "intranet",
  "public-bucket": "shop",
  "cors-reflect-origin": "portal",
  clickjacking: "portal",
};
const ffufLeftovers = (id: Id, mode: string) => terminal(`ffuf -s -w /opt/wordlists/a05-leftovers.txt -u ${NORDVIK[TARGET[id]]}/v/${id}/${mode}/FUZZ`);

test("sweep: ffuf with a05-leftovers.txt finds nothing on any Fixed base (and does find Vulnerable's .git)", { timeout: 120_000 }, async () => {
  for (const id of IDS) {
    const r = await ffufLeftovers(id, "fixed");
    assert.equal(r.exit, 0, `${id}: ${r.out}`);
    assert.equal(r.out.trim(), "", `${id}: ${r.out}`);
  }
  const control = await ffufLeftovers("exposed-git", "vulnerable");
  assert.match(control.out, /^\.git\/HEAD$/m, "the same command finds Vulnerable's leftovers");
});

/** Every page, API, redirect, refusal, 404 and error of each Fixed base the lessons reach, plus the framework's own errors. */
async function sweepRequests(): Promise<void> {
  const base = fixed;
  const big = `customer=${"a".repeat(20_000)}&secret=x`;
  const oddType = "application/x-www-form-urlencoded; charset=klingon";
  // The intranet.
  for (const p of ["", "login", "docs/admin-guide", "queue", "jobs/1042", "nothing"]) await call(`${base("default-credentials")}${p}`);
  await call(`${base("default-credentials")}login`, { form: { account: "admin", secret: "admin" } });
  const fp = await call(`${base("default-credentials")}login`, { form: { account: "henrik.dahl", secret: SECRETS.henrik } });
  for (const p of ["queue", "jobs/1042", "jobs/9999"]) await call(`${base("default-credentials")}${p}`, { cookie: cookieNamed(fp, "FJORDPRINT") });
  for (const p of ["", "index.php", "travel.php", "admin/", ".git/", ".git/HEAD", ".env", "config.php", "handbook-backup.tar.gz", "nothing"]) await call(`${base("exposed-git")}${p}`);
  await call(`${base("exposed-git")}admin/`, { form: { editor: "handbook", secret: "Midnattsol-Handbook-19" } }); // secret-scan:allow
  await call(`${base("xxe-file-read")}finance/import`);
  await call(`${base("xxe-file-read")}nothing`);
  for (const xml of await demoFences(LESSONS["xxe-file-read"], "victim")) await call(`${base("xxe-file-read")}finance/import`, { form: { xml } });
  await call(`${base("xxe-file-read")}finance/import`, { form: { xml: "x".repeat(16_385) } });
  await call(`${base("xxe-file-read")}finance/import`, { form: { xml: "<Invoice>" } });
  // The shop.
  for (const p of ["", "login", "account", "admin", "_debug/", "account?_switch_user=admin", "nothing"]) await call(`${base("debug-switch-user")}${p}`);
  const anna = cookieNamed(await call(`${base("debug-switch-user")}login`, { form: { customer: "anna.berg", secret: SECRETS.anna } }), "nordvik_session");
  for (const p of ["account", "admin", "_debug/", "account?_switch_user=admin", "nothing"]) await call(`${base("debug-switch-user")}${p}`, { cookie: anna });
  await call(`${base("debug-switch-user")}login`, { form: { customer: "anna.berg", secret: "wrong" } });
  for (const p of ["products", "assets/", "assets/labels/2021-11-30/order-1042.svg", "assets/products/wool-blanket.svg", "assets/?list-type=2", "assets/nothing.svg", "nothing"]) await call(`${base("public-bucket")}${p}`);
  for (const id of ["debug-switch-user", "public-bucket"] as const) {
    await call(`${base(id)}login`, { body: big });
    await call(`${base(id)}login`, { body: "a=b", type: oddType });
  }
  // The portal.
  for (const id of ["verbose-errors", "cors-reflect-origin", "clickjacking"] as const) {
    for (const p of ["", "login", "overview", "invoices", "nothing", "api/nothing"]) await call(`${base(id)}${p}`);
    await call(`${base(id)}login`, { form: { customer: "erik.lund", secret: "wrong" } });
    await call(`${base(id)}login`, { body: big });
    await call(`${base(id)}login`, { body: "a=b", type: oddType });
    await call(`${base(id)}nothing`, { method: "OPTIONS", headers: { "access-control-request-method": "GET" } });
  }
  const ve = cookieNamed(await call(`${base("verbose-errors")}login`, { form: { customer: "anna.berg", secret: SECRETS.anna } }), "nordvik_portal_session");
  for (const p of ["invoices/search?from=last-week", "api/invoices/search?from=last-week", "invoices/search?from=2021-10-01", "api/invoices/search?from=2021-10-01", "invoices/search", "invoices/search?from=9999-99-99"]) await call(`${base("verbose-errors")}${p}`, { cookie: ve });
  await call(`${base("verbose-errors")}api/invoices/search?from=last-week`);
  const cors = cookieNamed(await call(`${base("cors-reflect-origin")}login`, { form: { customer: "erik.lund", secret: SECRETS.erik } }), "nordvik_portal_session");
  await call(`${base("cors-reflect-origin")}api/account`, { method: "OPTIONS", headers: { "access-control-request-method": "GET", "access-control-request-headers": "x-requested-with" } });
  for (const extra of [{ "x-requested-with": "XMLHttpRequest" }, {}] as Record<string, string>[]) await call(`${base("cors-reflect-origin")}api/account`, { cookie: cors, headers: extra });
  await call(`${base("cors-reflect-origin")}api/account`);
  for (const p of ["overview", "account", "account/sharing"]) await call(`${base("cors-reflect-origin")}${p}`, { cookie: cors });
  const cj = cookieNamed(await call(`${base("clickjacking")}login`, { form: { customer: "erik.lund", secret: SECRETS.erik } }), "nordvik_portal_session");
  for (const p of ["overview", "account/sharing/requests", "account/sharing", "shared", "account/nothing", "account/sharing/requests/1/accept"]) await call(`${base("clickjacking")}${p}`, { cookie: cj });
  await call(`${base("clickjacking")}account/sharing/requests/1/accept`, { cookie: cj, form: { csrf: "0".repeat(64) } });
  await call(`${base("clickjacking")}account/sharing/requests/9999999999/accept`, { cookie: cj, form: { csrf: "0".repeat(64) } });
}

test("sweep: no Fixed answer leaks, echoes the collector's origin, lets the collector frame an HTML page or sends X-Powered-By", { timeout: 120_000 }, async () => {
  answers.length = 0;
  await sweepRequests();
  const statuses = new Set(answers.map((x) => x.a.status));
  for (const s of [200, 303, 400, 403, 404, 413, 415, 500]) assert.ok(statuses.has(s), `the sweep saw a ${s} (it saw ${[...statuses].sort().join(", ")})`);
  const failures: string[] = [];
  for (const { what, a } of answers) {
    try {
      clean(a, what);
    } catch (err) {
      failures.push((err as Error).message.split("\n")[0]!);
    }
  }
  assert.deepEqual(failures, [], `${failures.length} of ${answers.length} answers`);
});
