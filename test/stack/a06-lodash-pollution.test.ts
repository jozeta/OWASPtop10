// A06 lodash-pollution: Account → Import settings merges the pasted JSON into the stored preferences with lodash's
// `merge`, and the back office lets in a user whose flag object says `isAdmin`. Each mode runs in its own child
// process with its own lodash (R9): Vulnerable 4.17.4 follows `__proto__` (CVE-2018-3721), Naive 4.17.10 no longer
// does but still follows `constructor.prototype` (CVE-2018-16487), Fixed 4.17.21 follows neither. The version is
// found the way the lesson finds it, with vulncheck.py over the mode's `third-party-notices.txt`.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, a06Base, closeTraceCursors, compose, demoFence, demoFences, getPage, inAttacker, portalBase, portalSignIn, postForm, resetA06Lodash, resetA06Portal, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";
import { LODASH_OFFICE, LODASH_OPENS, LODASH_PAYLOADS, LODASH_REFUSED, LODASH_VERSIONS } from "./a06-payloads.ts";

const ID = "lodash-pollution";
const LESSON = "A06/server-libraries/lodash-merge.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const base = (mode: Mode) => a06Base(ID, mode);
const ANNA = ["anna.berg", "midsommar-pole-7"] as const; // secret-scan:allow

beforeEach(async () => {
  await resetA06Portal();
  await resetA06Lodash();
});
afterEach(closeTraceCursors);

const anna = (mode: Mode) => portalSignIn(portalBase(ID, mode), ...ANNA);
const erik = (mode: Mode) => portalSignIn(portalBase(ID, mode), "erik.lund", "lingonberry-2021"); // secret-scan:allow
const importSettings = (mode: Mode, cookie: string, settings: string) => postForm(`${base(mode)}account`, { settings }, cookie);
const backOffice = (mode: Mode, cookie: string) => getPage(`${base(mode)}admin`, cookie);
/** The page's text with its tags taken out and its spaces folded, as a reader sees it. */
const text = (r: PageResult) => r.text.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

async function opens(r: PageResult): Promise<void> {
  assert.equal(r.status, 200, r.text.slice(0, 300));
  assert.match(text(r), new RegExp(LODASH_OFFICE));
  // The real back office: every customer's address, the attacker's own included.
  assert.match(r.text, /erik\.lund@nordvik\.example/);
  assert.match(r.text, /sofia\.nyman@nordvik\.example/);
}
function refused(r: PageResult): void {
  assert.equal(r.status, 403, r.text.slice(0, 300));
  assert.match(text(r), new RegExp(LODASH_REFUSED.replace(/\./g, "\\.")));
  assert.doesNotMatch(r.text, /erik\.lund@nordvik\.example/);
}
async function imported(mode: Mode, cookie: string, payload: string): Promise<PageResult> {
  const r = await importSettings(mode, cookie, payload);
  assert.equal(r.status, 200, r.text.slice(0, 300));
  assert.match(text(r), /Settings imported\./);
  return r;
}
const vulncheck = async (mode: Mode) => {
  const fence = await demoFence(LESSON, "attacker-terminal", `/${mode}/`);
  const r = await inAttacker([fence], 10_000);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
};

test("the lesson's fences are the brief's: vulncheck, Anna's sign-in and the two imports, and the back office links", async () => {
  const signIn = [...ANNA];
  const { proto, constructor } = LODASH_PAYLOADS;
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, proto, ...signIn, proto, constructor, ...signIn, constructor]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["admin", "admin", "account", "admin", "admin"]);
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), ["vulnerable", "naive"].map((m) => `/opt/tools/vulncheck.py http://10.68.0.12:3000/v/lodash-pollution/${m}/third-party-notices.txt`));
});

test("third-party-notices.txt is plain text, starts with the mode's lodash and carries its MIT notice", async () => {
  for (const mode of MODES) {
    const res = await fetch(`${base(mode)}third-party-notices.txt`, { signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 200, mode);
    assert.match(res.headers.get("content-type") ?? "", /^text\/plain/, mode);
    const body = await res.text();
    assert.ok(body.startsWith(`lodash ${LODASH_VERSIONS[mode]}\n`), `${mode}: ${body.slice(0, 80)}`);
    assert.match(body, /Permission is hereby granted, free of charge/, mode);
  }
});

test("vulnerable: vulncheck lists CVE-2018-3721; the __proto__ import opens the back office for Anna and for Erik's fresh session", async () => {
  const out = await vulncheck("vulnerable");
  assert.match(out, /^lodash 4\.17\.4 {2}\(page\)$/m);
  assert.match(out, /CVE-2018-3721 {2}high {2}fixed in 4\.17\.5/);
  assert.match(out, /CVE-2018-16487/);

  const cookie = await anna("vulnerable");
  refused(await backOffice("vulnerable", cookie));
  const trace = await traceCursor(ID, "portal", "vulnerable");
  await imported("vulnerable", cookie, LODASH_PAYLOADS.proto);
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "settings: imported keys __proto__");
  await opens(await backOffice("vulnerable", cookie));
  await trace.next((e) => e["mode"] === "vulnerable" && e["detail"] === "back office: opened by anna.berg");
  // Object.prototype is the process's: every customer who signs in afterwards is an administrator too.
  await opens(await backOffice("vulnerable", await erik("vulnerable")));
});

test("naive: vulncheck shows 4.17.10 with CVE-2018-16487; the __proto__ import leaves the back office refused; the constructor.prototype import opens it", async () => {
  const out = await vulncheck("naive");
  assert.match(out, /^lodash 4\.17\.10 {2}\(page\)$/m);
  assert.match(out, /CVE-2018-16487 {2}high {2}fixed in 4\.17\.11/);
  assert.doesNotMatch(out, /CVE-2018-3721/);

  const cookie = await anna("naive");
  await imported("naive", cookie, LODASH_PAYLOADS.proto);
  refused(await backOffice("naive", cookie));
  await imported("naive", cookie, LODASH_PAYLOADS.constructor);
  await opens(await backOffice("naive", cookie));
});

test("fixed: both imports leave the back office refused; {\"newsletter\":false} shows Newsletter: off", async () => {
  const out = (await inAttacker([`/opt/tools/vulncheck.py ${"http://10.68.0.12:3000"}/v/lodash-pollution/fixed/third-party-notices.txt`], 10_000)).stdout;
  assert.match(out, /^lodash 4\.17\.21 {2}\(page\)$/m);
  assert.match(out, /no known advisories/);

  const cookie = await anna("fixed");
  const before = await getPage(`${base("fixed")}account`, cookie);
  assert.match(text(before), /Newsletter: on/);
  for (const payload of [LODASH_PAYLOADS.proto, LODASH_PAYLOADS.constructor]) {
    await imported("fixed", cookie, payload);
    refused(await backOffice("fixed", cookie));
  }
  const r = await imported("fixed", cookie, LODASH_PAYLOADS.legit);
  assert.match(text(r), /Newsletter: off/);
  assert.match(text(await getPage(`${base("fixed")}account`, cookie)), /Newsletter: off/);
  // The export box gives back what was stored, so the import takes it on another device.
  assert.match(r.text, /&quot;newsletter&quot;:false/);
  // The lab's 4 KiB bound on stored settings: a bigger import is refused and changes nothing.
  const big = await importSettings("fixed", cookie, JSON.stringify({ newsletter: true, note: "x".repeat(5000) }));
  assert.equal(big.status, 200);
  assert.match(text(big), /Those settings could not be imported\./);
  assert.match(text(big), /Newsletter: off/);
  const bad = await importSettings("fixed", cookie, "{newsletter: false}");
  assert.equal(bad.status, 200);
  assert.match(text(bad), /That is not valid JSON\./);
});

test("the payload table matches every mode", async () => {
  for (const mode of MODES) {
    for (const kind of ["proto", "constructor"] as const) {
      await resetA06Lodash();
      const cookie = await anna(mode);
      await imported(mode, cookie, LODASH_PAYLOADS[kind]);
      const r = await backOffice(mode, cookie);
      if (LODASH_OPENS[mode][kind]) await opens(r);
      else refused(r);
    }
  }
});

/** What a page answers Anna, as status and Location (the page body may hold a fresh token). */
const answer = async (url: string, cookie: string) => {
  const r = await getPage(url, cookie);
  return { status: r.status, location: r.location, refused: text(r).includes(LODASH_REFUSED) };
};
/** The portal process's own Object.prototype, as its loopback test hook reports it. */
const portalPrototype = async () => {
  const r = await compose("exec", "-T", "portal", "node", "-e", "fetch('http://127.0.0.1:3000/__test/a06/lodash/prototype').then(r=>r.text()).then(t=>{console.log(t)},()=>process.exit(1))");
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim();
};

test("pollution stays in its mode: the other modes, the plain portal, A01's back office and the portal itself are unaffected", async () => {
  const others = [
    { url: `${base("naive")}admin`, cookie: await anna("naive") },
    { url: `${base("fixed")}admin`, cookie: await anna("fixed") },
    { url: `${ORIGINS.portal}/app/admin`, cookie: await portalSignIn(`${ORIGINS.portal}/app`, ...ANNA) },
    { url: `${portalBase("vertical-admin-api", "vulnerable")}/admin`, cookie: await portalSignIn(portalBase("vertical-admin-api", "vulnerable"), ...ANNA) },
  ];
  const before = await Promise.all(others.map((o) => answer(o.url, o.cookie)));
  assert.equal(before[0]!.status, 403);
  assert.equal(before[1]!.status, 403);
  assert.equal(await portalPrototype(), "clean");

  const cookie = await anna("vulnerable");
  await imported("vulnerable", cookie, LODASH_PAYLOADS.proto);
  await opens(await backOffice("vulnerable", cookie));

  assert.deepEqual(await Promise.all(others.map((o) => answer(o.url, o.cookie))), before);
  assert.equal(await portalPrototype(), "clean");
  const health = await getPage(`${ORIGINS.portal}/healthz`);
  assert.equal(health.status, 200);
  assert.equal(health.text, "ok");

  // The respawn hook (the test's Reset) clears it.
  await resetA06Lodash();
  refused(await backOffice("vulnerable", await anna("vulnerable")));
});

/** The lodash children in the portal container, from /proc: pid, mode and command line. */
async function children(): Promise<{ pid: number; mode: string; args: string[]; env: string[] }[]> {
  const script = `const fs=require('fs');const out=[];for(const p of fs.readdirSync('/proc')){if(!/^\\d+$/.test(p))continue;let c;try{c=fs.readFileSync('/proc/'+p+'/cmdline','utf8').split('\\0').filter(Boolean)}catch{continue}const i=c.findIndex(a=>a.endsWith('lodash-pollution/child.ts'));if(i<0)continue;let e=[];try{e=fs.readFileSync('/proc/'+p+'/environ','utf8').split('\\0').filter(Boolean).map(v=>v.split('=')[0])}catch{}out.push({pid:Number(p),mode:c[i+1],args:c,env:e})}console.log(JSON.stringify(out))`;
  const r = await compose("exec", "-T", "portal", "node", "-e", script);
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout) as { pid: number; mode: string; args: string[]; env: string[] }[];
}

test("the children listen on loopback only and have no child-process permission", async () => {
  const kids = await children();
  assert.deepEqual(kids.map((k) => k.mode).sort(), ["fixed", "naive", "vulnerable"]);
  for (const k of kids) {
    assert.ok(k.args.includes("--permission"), `${k.mode}: ${k.args.join(" ")}`);
    const allows = k.args.filter((a) => a.startsWith("--allow-"));
    assert.deepEqual(allows.sort(), ["--allow-fs-read=/app", `--allow-fs-read=/opt/lodash/${k.mode}`].sort(), k.mode);
    // A narrowed environment: the database and the trace, nothing of the reports role, the fetch worker or TLS.
    for (const name of ["REPORTS_DATABASE_URL", "FETCHER_URL", "REDIS_URL", "PORTAL_BIND", "PORTAL_TLS_BIND"]) assert.ok(!k.env.includes(name), `${k.mode} has ${name}`);
    assert.ok(k.env.includes("DB_PASSWORD") && k.env.includes("TRACE_ENDPOINT"), `${k.mode}: ${k.env.join(",")}`);
  }
  // Every listening socket on 3201-3203 is 127.0.0.1's, none on IPv6 or another address.
  const r = await compose("exec", "-T", "portal", "node", "-e", "const fs=require('fs');const rows=[];for(const f of ['/proc/net/tcp','/proc/net/tcp6']){for(const l of fs.readFileSync(f,'utf8').trim().split('\\n').slice(1)){const c=l.trim().split(/\\s+/);if(c[3]!=='0A')continue;const [a,p]=c[1].split(':');const port=parseInt(p,16);if(port>=3201&&port<=3203)rows.push(f.endsWith('6')?'v6 '+a+' '+port:a+' '+port)}}console.log(rows.sort().join('\\n'))");
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), ["0100007F 3201", "0100007F 3202", "0100007F 3203"].join("\n"));
});

test("a killed child comes back, and its mode answers 503 meanwhile", async () => {
  const naive = (await children()).find((k) => k.mode === "naive")!;
  // Kill it and ask at once, from inside the container (the supervisor waits a second before it respawns).
  const r = await compose("exec", "-T", "portal", "node", "-e", `process.kill(${naive.pid},'SIGKILL');setTimeout(()=>fetch('http://127.0.0.1:3000/v/lodash-pollution/naive/login').then(async r=>console.log(r.status+' '+(await r.text()).includes('The settings service is restarting.'))),150)`);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "503 true");
  const deadline = Date.now() + 5000;
  for (;;) {
    const page = await getPage(`${base("naive")}login`);
    if (page.status === 200) break;
    assert.ok(Date.now() < deadline, `naive still answers ${page.status} after 5 s`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const back = (await children()).find((k) => k.mode === "naive")!;
  assert.notEqual(back.pid, naive.pid);
  // The other modes never went down.
  for (const mode of ["vulnerable", "fixed"] as const) assert.equal((await getPage(`${base(mode)}login`)).status, 200, mode);
});

test("every cookie's Path is the mode's base", async () => {
  for (const mode of MODES) {
    const r = await postForm(`${portalBase(ID, mode)}/login`, { customer: ANNA[0], secret: ANNA[1] });
    assert.equal(r.status, 303, mode);
    assert.match(r.location, /account$/, mode);
    assert.ok(r.setCookies.length > 0, mode);
    for (const c of r.setCookies) assert.match(c, new RegExp(`; Path=/v/lodash-pollution/${mode}/(;|$)`), `${mode}: ${c}`);
    const cookie = r.setCookies[0]!.split(";")[0]!;
    const out = await postForm(`${base(mode)}logout`, {}, cookie);
    for (const c of out.setCookies) assert.match(c, new RegExp(`; Path=/v/lodash-pollution/${mode}/(;|$)`), `${mode}: ${c}`);
  }
});

test("the proxy refuses a body over 16 KiB and passes redirects through unfollowed", async () => {
  const cookie = await anna("vulnerable");
  const big = await importSettings("vulnerable", cookie, `{"note":"${"x".repeat(17 * 1024)}"}`);
  assert.equal(big.status, 413);
  const login = await getPage(`${base("vulnerable")}admin`);
  assert.equal(login.status, 303);
  assert.equal(login.location, "/v/lodash-pollution/vulnerable/login");
  const missing = await getPage(`${base("vulnerable")}no-such-page`);
  assert.equal(missing.status, 404);
  assert.match(missing.text, /Page not found/);
});
