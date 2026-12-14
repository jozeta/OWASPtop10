import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_REVIEW_LESSON, IDENTITIES, LANDING, MAIL_IDENTITY, RESET_LESSONS, RESET_MAIL_WAIT_MS, SIGN_IN_FIELDS, attackerPageUrl, chatReviewRoute, chatReviewUrl, landedOn, linkUrl, mailLoginUrl, modeBase, offPortal, onPortalLogin, onSignInPage, parseRun, resetLinkRoute, resetMailLink, RunError, waitForResetMail, wifiBase } from "../../victim/src/actions.ts";
import { launchWifiBrowser } from "../../victim/src/browser.ts";
import { VICTIM_ACTIONS, VictimCommandError, parseVictimCommand } from "../../packages/trace/src/victim.ts";

const base = modeBase(8081, "xss-keylogger", "naive");

test("the mode base is the shop's loopback URL the presenter's browser uses", () => {
  assert.equal(base, "http://127.0.0.1:8081/v/xss-keylogger/naive/");
});

test("erik-follows-link builds its URL under the base, on the login page", () => {
  assert.equal(linkUrl(base, "login?msg=x"), `${base}login?msg=x`);
  assert.equal(linkUrl(base, "login"), `${base}login`);
  // The URL parser encodes what a browser would.
  assert.equal(linkUrl(base, "login?msg=<script src=//127.0.0.1:8091/k.js></script>"), `${base}login?msg=%3Cscript%20src=//127.0.0.1:8091/k.js%3E%3C/script%3E`);
});

test("a path that resolves outside the mode's login page is refused", () => {
  for (const path of ["../vulnerable/login", "../../other/naive/login", "//evil.example/login", "/login", "http://127.0.0.1:8082/v/xss-keylogger/naive/login", "login/../admin", "%2e%2e/vulnerable/login", "loginx", "admin", "http://[bad"]) {
    assert.equal(linkUrl(base, path), null, path);
  }
});

test("the seeded identities are the shop's admin and Erik", () => {
  assert.deepEqual(IDENTITIES["admin"], { user: "admin", password: "nordvik-admin-demo-only" }); // secret-scan:allow
  assert.deepEqual(IDENTITIES["erik.lund"], { user: "erik.lund", password: "lingonberry-2021" }); // secret-scan:allow
});

test("parseRun takes a valid run and refuses everything else", () => {
  assert.deepEqual(parseRun({ action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "fixed" }), { action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "fixed" });
  assert.deepEqual(parseRun({ action: "erik-follows-link", path: "login?msg=hi", variant: "xss-keylogger", mode: "vulnerable" }), {
    action: "erik-follows-link",
    path: "login?msg=hi",
    variant: "xss-keylogger",
    mode: "vulnerable",
  });
  for (const body of [
    null,
    [],
    "admin-reads-support",
    {},
    { action: "admin-reads-support", variant: "sqli-auth-bypass" },
    { action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "bogus" },
    { action: "admin-reads-support", variant: "../x", mode: "fixed" },
    { action: "admin-reads-support", variant: "a".repeat(65), mode: "fixed" },
    { action: "admin-reads-support", variant: "Upper", mode: "fixed" },
    { action: "admin-reads-support", path: "login", variant: "x", mode: "fixed" },
    { action: "erik-follows-link", variant: "x", mode: "fixed" },
    { action: "erik-follows-link", path: "admin", variant: "x", mode: "fixed" },
    { action: "erik-follows-link", path: "login?a=1 b", variant: "x", mode: "fixed" },
    { action: "erik-follows-link", path: 5, variant: "x", mode: "fixed" },
    { action: "constructor", variant: "x", mode: "fixed" },
    { action: "erik-follows-link admin", variant: "x", mode: "fixed" },
  ]) {
    assert.throws(() => parseRun(body), RunError, JSON.stringify(body));
  }
});

test("CR1: a sign-in counts only when it lands on the user's own page, never back on login", () => {
  assert.equal(LANDING.shop["admin"], "admin");
  assert.equal(LANDING.shop["erik.lund"], "account");
  assert.equal(LANDING.portal["erik.lund"], "invoices");
  // LLM05 chat-reply-xss (P-F6): the portal's admin lands in the back office.
  assert.equal(LANDING.portal["admin"], "admin");
  assert.equal(landedOn(base, `${base}admin`, "admin"), true);
  assert.equal(landedOn(base, `${base}account?x=1`, "account"), true);
  for (const url of [`${base}login`, `${base}login?msg=x`, `${base}account`, "http://127.0.0.1:8081/v/other/naive/admin", "not a url"]) {
    assert.equal(landedOn(base, url, "admin"), false, url);
  }
});

const portal = modeBase(8082, "csrf-get", "fixed");

test("the portal's mode base is its loopback URL, and its links stay on its login page", () => {
  assert.equal(portal, "http://127.0.0.1:8082/v/csrf-get/fixed/");
  assert.equal(linkUrl(portal, "login?next=//127.0.0.1:8091/phish/portal/fixed"), `${portal}login?next=//127.0.0.1:8091/phish/portal/fixed`);
  for (const path of ["../vulnerable/login?next=x", "//127.0.0.1:8091/phish/portal/fixed", "invoices?next=x"]) assert.equal(linkUrl(portal, path), null, path);
});

test("an attacker page is the collector's page for the lesson's mode", () => {
  assert.equal(attackerPageUrl(8091, "csrf/einvoice", "fixed"), "http://127.0.0.1:8091/csrf/einvoice/fixed");
  for (const path of ["phish/portal", "csrf/../x", "csrf/a/b", "/csrf/a", "csrf/A"]) {
    assert.throws(() => attackerPageUrl(8091, path, "fixed"), RunError, path);
  }
});

test("parseRun takes the portal actions", () => {
  assert.deepEqual(parseRun({ action: "erik-opens-attacker-page", path: "csrf/einvoice", variant: "csrf-get", mode: "fixed" }), {
    action: "erik-opens-attacker-page",
    path: "csrf/einvoice",
    variant: "csrf-get",
    mode: "fixed",
  });
  for (const body of [
    { action: "erik-opens-attacker-page", variant: "csrf-get", mode: "fixed" },
    { action: "erik-opens-attacker-page", path: "phish/portal", variant: "csrf-get", mode: "fixed" },
    { action: "erik-follows-portal-link", path: "login?next=a&b=c", variant: "open-redirect", mode: "fixed" },
  ]) {
    assert.throws(() => parseRun(body), RunError, JSON.stringify(body));
  }
});

test("T17c: any login page on the portal's origin, in any mode, is a failed sign-in", () => {
  for (const url of [`${portal}login`, `${portal}login?next=x`, "http://127.0.0.1:8082/v/open-redirect/vulnerable/login", "http://127.0.0.1:8082/app/login"]) {
    assert.equal(onPortalLogin(portal, url), true, url);
  }
  for (const url of [`${portal}invoices`, "http://127.0.0.1:8091/phish/portal/vulnerable", "http://127.0.0.1:8091/v/x/naive/login", `${portal}login/x`, `${portal}xlogin`, "not a url"]) {
    assert.equal(onPortalLogin(portal, url), false, url);
  }
});

test("the look-alike is looked for only off the portal's origin", () => {
  assert.equal(offPortal(portal, "http://127.0.0.1:8091/phish/portal/vulnerable"), true);
  assert.equal(offPortal(portal, "http://localhost:8082/v/csrf-get/fixed/login"), true);
  // The real portal's own login form is never the look-alike, on any of its pages.
  assert.equal(offPortal(portal, `${portal}login`), false);
  assert.equal(offPortal(portal, "http://127.0.0.1:8082/v/other/naive/login"), false);
  assert.equal(offPortal(portal, "not a url"), false);
});

test("Henrik is the intranet's staff member, signing in with its staff and secret fields", () => {
  assert.deepEqual(IDENTITIES["henrik.dahl"], { user: "henrik.dahl", password: "Fjord-Admin-2019" }); // secret-scan:allow
  assert.deepEqual(SIGN_IN_FIELDS.intranet, { user: "staff", password: "secret" });
  assert.deepEqual(SIGN_IN_FIELDS.portal, { user: "customer", password: "secret" });
  assert.deepEqual(SIGN_IN_FIELDS.shop, { user: "customer", password: "secret" });
  // His landing is the directory, the mode's base itself.
  assert.equal(LANDING.intranet["henrik.dahl"], "");
  const intranet = modeBase(8083, "session-fixation", "naive");
  assert.equal(landedOn(intranet, intranet, ""), true);
  assert.equal(landedOn(intranet, `${intranet}sso/login`, ""), false);
});

test("an attacker link must land on the target's sign-in page under the mode base", () => {
  const b = modeBase(8082, "x", "naive");
  // The portal signs in at login, the intranet at sso/login; neither takes the other's page.
  assert.equal(onSignInPage(b, "http://127.0.0.1:8082/v/x/naive/login?sid=abc123", "portal"), true);
  assert.equal(onSignInPage(b, "http://127.0.0.1:8082/v/x/naive/login", "portal"), true);
  assert.equal(onSignInPage(b, "http://127.0.0.1:8082/v/x/naive/sso/login", "intranet"), true);
  assert.equal(onSignInPage(b, "http://127.0.0.1:8082/v/x/naive/sso/login?next=x", "intranet"), true);
  assert.equal(onSignInPage(b, "http://127.0.0.1:8082/v/x/naive/sso/login", "portal"), false, "sso/login is not the portal's");
  assert.equal(onSignInPage(b, "http://127.0.0.1:8082/v/x/naive/login", "intranet"), false, "login is not the intranet's");
  for (const url of [
    "http://127.0.0.1:8091/phish/portal-sid/naive",
    "http://127.0.0.1:8091/v/x/naive/login",
    "http://127.0.0.1:8082/v/x/fixed/login",
    "http://127.0.0.1:8082/v/y/naive/login",
    "http://127.0.0.1:8082/v/x/naive/invoices",
    "http://127.0.0.1:8082/v/x/naive/login/x",
    "http://127.0.0.1:8082/v/x/naive/loginx",
    "http://127.0.0.1:8082/v/x/naive/xlogin",
    "http://127.0.0.1:8082/v/x/naive/ssologin",
    "http://127.0.0.1:8082/v/x/naive/sso/loginx",
    "http://127.0.0.1:8082/v/x/naive/sso/login/x",
    "http://127.0.0.1:8082/v/x/naivelogin",
    "http://localhost:8082/v/x/naive/login",
    "not a url",
  ]) {
    for (const target of ["portal", "intranet"] as const) assert.equal(onSignInPage(b, url, target), false, `${target} ${url}`);
  }
});

test("the fixation links are the collector's pages the action allows, for the lesson's mode", () => {
  assert.equal(attackerPageUrl(8091, "phish/sso", "naive", "henrik-follows-attacker-link"), "http://127.0.0.1:8091/phish/sso/naive");
  assert.equal(attackerPageUrl(8091, "phish/portal-sid-issued", "fixed", "erik-follows-attacker-link"), "http://127.0.0.1:8091/phish/portal-sid-issued/fixed");
  assert.throws(() => attackerPageUrl(8091, "phish/portal-sid", "naive", "henrik-follows-attacker-link"), RunError);
  assert.throws(() => attackerPageUrl(8091, "csrf/refund", "naive", "erik-follows-attacker-link"), RunError);
  assert.throws(() => attackerPageUrl(8091, "phish/sso", "naive", "erik-opens-attacker-page"), RunError);
});

test("parseRun takes the fixation actions", () => {
  assert.deepEqual(parseRun({ action: "henrik-follows-attacker-link", path: "phish/sso", variant: "session-fixation", mode: "vulnerable" }), {
    action: "henrik-follows-attacker-link",
    path: "phish/sso",
    variant: "session-fixation",
    mode: "vulnerable",
  });
  for (const body of [
    { action: "henrik-follows-attacker-link", variant: "session-fixation", mode: "vulnerable" },
    { action: "henrik-follows-attacker-link", path: "phish/portal-sid", variant: "session-fixation", mode: "vulnerable" },
    { action: "erik-follows-attacker-link", path: "csrf/refund", variant: "session-id-in-url", mode: "vulnerable" },
  ]) {
    assert.throws(() => parseRun(body), RunError, JSON.stringify(body));
  }
});

test("A02: the three portal actions parse, with the paths their patterns allow", () => {
  assert.equal(VICTIM_ACTIONS["erik-signs-in-on-wifi"].label, "Erik signs in to the portal from the hotel Wi-Fi");
  assert.equal(VICTIM_ACTIONS["erik-shares-invoice"].label, "Erik shares his latest invoice with his accountant");
  assert.equal(VICTIM_ACTIONS["erik-opens-help-link"].label, "Erik, signed in to the Nordvik app, opens a help link");
  for (const a of ["erik-signs-in-on-wifi", "erik-shares-invoice", "erik-opens-help-link"] as const) {
    assert.equal(VICTIM_ACTIONS[a].who, "erik.lund");
    assert.equal(VICTIM_ACTIONS[a].target, "portal");
  }
  assert.deepEqual(parseVictimCommand("erik-signs-in-on-wifi"), { action: "erik-signs-in-on-wifi" });
  assert.deepEqual(parseVictimCommand("erik-shares-invoice"), { action: "erik-shares-invoice" });
  assert.deepEqual(parseVictimCommand("erik-opens-help-link help#q=%3Cb%3E"), { action: "erik-opens-help-link", path: "help#q=%3Cb%3E" });
  assert.deepEqual(parseVictimCommand(`erik-opens-help-link help#q=${"a".repeat(1500)}`).path?.length, 1507);
});

test("A02: the three portal actions refuse bad paths", () => {
  for (const text of [
    "erik-signs-in-on-wifi help",
    "erik-shares-invoice x",
    "erik-opens-help-link",
    "erik-opens-help-link help#q=a b",
    `erik-opens-help-link help#q=${"a".repeat(1501)}`,
    "erik-opens-help-link help#q=",
    "erik-opens-help-link help?q=x",
    "erik-opens-help-link login#q=x",
    "erik-opens-help-link help",
    "erik-opens-help-link ../help#q=x",
  ]) {
    assert.throws(() => parseVictimCommand(text), VictimCommandError, text);
  }
  assert.throws(() => parseRun({ action: "erik-opens-help-link", path: "help#q=a b", variant: "token-in-localstorage", mode: "fixed" }), RunError);
  assert.deepEqual(parseRun({ action: "erik-signs-in-on-wifi", variant: "cleartext-login", mode: "naive" }), { action: "erik-signs-in-on-wifi", variant: "cleartext-login", mode: "naive" });
});

test("A02: the Wi-Fi base is the portal's own name over plain HTTP, and a landing may end in a slash", () => {
  assert.equal(wifiBase("cleartext-login", "fixed"), "http://portal.nordvik.example/v/cleartext-login/fixed/");
  const b = modeBase(8082, "token-in-localstorage", "fixed");
  assert.equal(landedOn(b, `${b}app/`, "app"), true);
  assert.equal(landedOn(b, `${b}app`, "app"), true);
  assert.equal(landedOn(b, `${b}apple`, "app"), false);
});

test("A02: launchWifiBrowser refuses anything that is not one PEM certificate, before it launches", async () => {
  for (const bad of ["", "hello", "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n", "-----BEGIN CERTIFICATE-----\n" + "A".repeat(20_000) + "\n-----END CERTIFICATE-----\n"]) { // secret-scan:allow (a made-up non-certificate PEM header)
    await assert.rejects(() => launchWifiBrowser(bad), /certificate/i);
  }
});

const FAKE_CA = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n";

async function withFakeCertutil(script: string, check: (certutil: string, root: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "fake-certutil-"));
  try {
    const bin = join(dir, "certutil");
    await writeFile(bin, `#!/bin/sh\n${script}\n`);
    await chmod(bin, 0o755);
    const root = join(dir, "home");
    await mkdir(root);
    await check(bin, root);
    assert.deepEqual(await readdir(root), [], "no per-run HOME is left");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("A02: a certutil that fails is an error, and the run's HOME is removed", async () => {
  await withFakeCertutil("echo broken >&2; exit 3", async (certutil, root) => {
    await assert.rejects(() => launchWifiBrowser(FAKE_CA, { root, certutil }));
  });
});

test("A02: a certutil that hangs is killed after its bound, and the run's HOME is removed", async () => {
  await withFakeCertutil("sleep 30", async (certutil, root) => {
    const t0 = Date.now();
    await assert.rejects(() => launchWifiBrowser(FAKE_CA, { root, certutil, certutilMs: 300 }));
    assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
  });
});

test("A02: a CA with another subject is refused even when certutil accepts it", async () => {
  await withFakeCertutil('case "$*" in *-L*) echo "Subject: CN=Some Other CA";; esac', async (certutil, root) => {
    await assert.rejects(() => launchWifiBrowser(FAKE_CA, { root, certutil }), /Nordvik Demo Root CA/);
  });
});

test("A02: a browser whose close hangs is abandoned after the bound, and every process with the run's HOME is killed", async () => {
  await withFakeCertutil('case "$*" in *-L*) echo "Subject: CN=Nordvik Demo Root CA (NOT REAL)";; esac', async (certutil, root) => {
    const proc = await mkdtemp(join(tmpdir(), "fake-proc-"));
    try {
      const killed: Array<[number, string]> = [];
      const w = await launchWifiBrowser(FAKE_CA, {
        root,
        certutil,
        closeMs: 200,
        procRoot: proc,
        kill: (pid, signal) => void killed.push([pid, signal]),
        launch: async (o) => {
          const home = (o.env as Record<string, string>)["HOME"]!;
          // A Chromium main process and its renderer carry the run's HOME; an unrelated process and the bot itself do not.
          for (const [pid, env] of [["4001", `A=1\0HOME=${home}\0`], ["4002", `HOME=${home}\0X=2\0`], ["4003", "HOME=/home/node\0"], [String(process.pid), `HOME=${home}\0`], ["self", `HOME=${home}\0`]] as const) {
            await mkdir(join(proc, pid), { recursive: true });
            await writeFile(join(proc, pid, "environ"), env);
          }
          return { close: () => new Promise<void>(() => {}) } as never;
        },
      });
      const t0 = Date.now();
      await w.dispose();
      assert.ok(Date.now() - t0 < 3000, "gave up after the bound");
      assert.deepEqual(killed.sort(), [[4001, "SIGKILL"], [4002, "SIGKILL"]]);
    } finally {
      await rm(proc, { recursive: true, force: true });
    }
  });
});

test("A02: a browser that closes in time is not killed", async () => {
  await withFakeCertutil('case "$*" in *-L*) echo "Subject: CN=Nordvik Demo Root CA (NOT REAL)";; esac', async (certutil, root) => {
    const killed: number[] = [];
    const w = await launchWifiBrowser(FAKE_CA, { root, certutil, kill: (pid) => void killed.push(pid), launch: async () => ({ close: async () => {} }) as never });
    await w.dispose();
    assert.deepEqual(killed, []);
  });
});

test("runAction gives the run's context the run's own budget as its default timeout", async () => {
  const { runAction } = await import("../../victim/src/actions.ts");
  const timeouts: number[] = [];
  const fakeBrowser = {
    newContext: async () => ({
      setDefaultTimeout: (ms: number) => void timeouts.push(ms),
      newPage: async () => {
        throw new Error("stop here");
      },
      close: async () => {},
    }),
  } as never;
  const result = await runAction(fakeBrowser, { action: "admin-reads-support", variant: "sqli-auth-bypass", mode: "fixed" }, () => {}, { shop: 1, portal: 2, intranet: 3, collector: 4, mail: 5 }, 4321);
  assert.equal(result.ok, false);
  assert.deepEqual(timeouts, [4321]);
});

test("D2: no victim bot action may open the out-of-band callbacks page (loot/oob) or anything under loot/", () => {
  for (const [action, spec] of Object.entries(VICTIM_ACTIONS)) {
    if (spec.path === null) continue;
    for (const path of ["loot/oob", "loot/oob/vulnerable", "loot/", "loot/x"]) assert.doesNotMatch(path, spec.path, `${action}: ${path}`);
  }
  for (const action of ["erik-opens-attacker-page", "erik-follows-attacker-link", "henrik-follows-attacker-link", "erik-plays-attacker-game"] as const) {
    assert.throws(() => attackerPageUrl(8091, "loot/oob", "vulnerable", action), RunError, action);
  }
  assert.throws(() => parseVictimCommand("erik-opens-attacker-page loot/oob"), VictimCommandError);
});

// A04 reset-host-poisoning (R11, P9, T1-S2): the bot clicks the link in Erik's newest reset mail, wherever the request
// that made it said, but only when the link's origin (parsed, so a user name before "@" is not the host) is the portal's
// or the collector's loopback origin, and never under /loot/. A string prefix check would pass the userinfo trick.
const PORTS = { shop: 8081, portal: 8082, intranet: 8083, collector: 8091, mail: 8092 };

test("A04: erik-opens-reset-mail takes no path, signs in to Erik's mailbox on the mail forwarder, and is the portal's", () => {
  const spec = VICTIM_ACTIONS["erik-opens-reset-mail"];
  assert.equal(spec.who, "erik.lund");
  assert.equal(spec.target, "portal");
  assert.equal(spec.path, null);
  assert.equal(spec.label, "Erik opens Nordvik's reset mail and clicks its link");
  assert.deepEqual(parseVictimCommand("erik-opens-reset-mail"), { action: "erik-opens-reset-mail" });
  for (const text of ["erik-opens-reset-mail loot/oob", "erik-opens-reset-mail login", "erik-opens-reset-mail http://127.0.0.1:8091/oob/x"]) {
    assert.throws(() => parseVictimCommand(text), VictimCommandError, text);
  }
  assert.deepEqual(parseRun({ action: "erik-opens-reset-mail", variant: "reset-host-poisoning", mode: "naive" }), { action: "erik-opens-reset-mail", variant: "reset-host-poisoning", mode: "naive" });
  assert.throws(() => parseRun({ action: "erik-opens-reset-mail", path: "loot/oob", variant: "reset-host-poisoning", mode: "naive" }), RunError);
  assert.deepEqual(MAIL_IDENTITY, { address: "erik.lund@nordvik.example", password: "kanelbulle-88" }); // secret-scan:allow
  assert.equal(mailLoginUrl(8092), "http://127.0.0.1:8092/login?address=erik.lund%40nordvik.example");
});

test("D2 + A04: the reset mail's link is followed only to the portal's or the collector's origin, never under /loot/", () => {
  for (const ok of [
    "http://127.0.0.1:8082/v/reset-host-poisoning/fixed/reset/choose?token=ab",
    "http://127.0.0.1:8091/oob/vulnerable/v/reset-host-poisoning/vulnerable/reset/choose?token=ab",
    // The Naive bypass: the part before "@" is a user name; the origin is the collector's.
    "http://127.0.0.1:8082@127.0.0.1:8091/oob/naive/v/reset-host-poisoning/naive/reset/choose?token=ab",
  ]) {
    const mode = /\/(vulnerable|naive|fixed)\//.exec(ok)![1]! as "vulnerable" | "naive" | "fixed";
    assert.equal(resetMailLink(ok, PORTS, mode), new URL(ok).href, ok);
  }
  for (const no of [
    // The portal: only the lesson's own pages for the run's mode (the parsed path, never a prefix of the text).
    "http://127.0.0.1:8082/v/token-in-localstorage/vulnerable/help#q=/v/reset-host-poisoning/vulnerable/reset/choose?token=ab",
    "http://127.0.0.1:8082/v/token-in-localstorage/vulnerable/help?x=/v/reset-host-poisoning/vulnerable/reset/choose",
    "http://127.0.0.1:8082/v/reset-host-poisoning/naive/reset/choose?token=ab",
    "http://127.0.0.1:8082/v/reset-host-poisoning/vulnerable/../../token-in-localstorage/vulnerable/help",
    "http://127.0.0.1:8082/v/reset-host-poisoning/vulnerable/%2e%2e/%2e%2e/token-in-localstorage/vulnerable/help",
    "http://127.0.0.1:8082/v/reset-host-poisoning/vulnerable",
    "http://127.0.0.1:8082/v/reset-host-poisoning/vulnerablex/reset/choose",
    "http://127.0.0.1:8082/app/login?next=/v/reset-host-poisoning/vulnerable/reset/choose",
    "http://127.0.0.1:8082/static/nordvik.css",
    "http://127.0.0.1:8082/",
    "http://127.0.0.1:8091/loot/oob/vulnerable",
    "http://127.0.0.1:8091/loot/",
    "http://127.0.0.1:8091/oob/../loot/oob/vulnerable",
    "http://127.0.0.1:8091/oob/%2e%2e/loot/oob/naive",
    "http://127.0.0.1:8082@127.0.0.1:8091/loot/oob/naive",
    "http://127.0.0.1:8091/LOOT/oob/naive",
    // The collector's other pages: only /oob/ (its plain-200 out-of-band log) is allowed there.
    "http://127.0.0.1:8091/",
    "http://127.0.0.1:8091/log.txt",
    "http://127.0.0.1:8091/phish/sso/naive",
    "http://127.0.0.1:8091/phish/sso/naive?x=/v/reset-host-poisoning/naive/reset/choose?token=ab",
    "http://127.0.0.1:8091/csrf/x/naive",
    "http://127.0.0.1:8091/oob",
    "http://127.0.0.1:8082@127.0.0.1:8091/log.txt",
    // A string prefix check would take these: the host is after the "@".
    "http://127.0.0.1:8082@10.68.0.20:8000/oob/naive/x",
    "http://127.0.0.1:8082@example.org/x",
    "http://127.0.0.1:8091.example.org/x",
    "http://127.0.0.1:80821/x",
    "http://10.68.0.20:8000/oob/x",
    "http://10.68.0.12:3000/v/reset-host-poisoning/vulnerable/reset/choose?token=ab",
    "https://127.0.0.1:8091/oob/x",
    "http://localhost:8091/oob/x",
    "http://127.0.0.1:8081/v/x/vulnerable/login",
    "http://127.0.0.1:8092/",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "not a url",
    "",
  ]) {
    assert.throws(() => resetMailLink(no, PORTS, "vulnerable"), (err: unknown) => err instanceof RunError && err.message === "the link leaves the lab", no);
  }
});

test("A04: while the reset link opens, a request outside the rule is never sent and a redirect is never followed", async () => {
  /** A fake Playwright route for `url` whose fetch answers `status`; records what the handler did. */
  const fake = (url: string, status = 200, navigation = true) => {
    const did: string[] = [];
    const route = {
      request: () => ({ url: () => url, isNavigationRequest: () => navigation }),
      abort: async (code?: string) => void did.push(`abort ${code}`),
      fetch: async (o: { maxRedirects: number }) => (did.push(`fetch maxRedirects=${o.maxRedirects}`), { status: () => status }),
      fulfill: async (o: { response: { status(): number } }) => void did.push(`fulfill ${o.response.status()}`),
    };
    return { route, did };
  };
  const redirects: string[] = [];
  const handle = resetLinkRoute(PORTS, "naive", (from) => redirects.push(from));
  const ok = fake("http://127.0.0.1:8091/oob/naive/v/reset-host-poisoning/naive/reset/choose?token=ab");
  await handle(ok.route);
  assert.deepEqual(ok.did, ["fetch maxRedirects=0", "fulfill 200"]);
  // The lesson's page, and the portal's stylesheet and frame.js as that page's subresources (never as a page).
  for (const [url, navigation] of [
    ["http://127.0.0.1:8082/v/reset-host-poisoning/naive/reset/choose?token=ab", true],
    ["http://127.0.0.1:8082/static/nordvik.css", false],
    ["http://127.0.0.1:8082/static/frame.js", false],
  ] as const) {
    const r = fake(url, 200, navigation);
    await handle(r.route);
    assert.deepEqual(r.did, ["fetch maxRedirects=0", "fulfill 200"], url);
  }
  // Not in the rule: aborted before anything is sent.
  for (const [url, navigation] of [
    ["http://127.0.0.1:8091/", true],
    ["http://127.0.0.1:8091/log.txt", true],
    ["http://127.0.0.1:8091/phish/sso/naive", true],
    ["http://127.0.0.1:8091/csrf/x/naive", true],
    ["http://127.0.0.1:8083/v/x/naive/sso/login", true],
    // Another lesson's page on the portal (its DOM XSS), as a page or a frame's source, and another mode's page.
    ["http://127.0.0.1:8082/v/token-in-localstorage/naive/help#q=x", true],
    ["http://127.0.0.1:8082/v/token-in-localstorage/naive/help", false],
    ["http://127.0.0.1:8082/v/reset-host-poisoning/vulnerable/reset/choose?token=ab", true],
    ["http://127.0.0.1:8082/static/a02/help.js", true],
    ["http://127.0.0.1:8082/app/login", false],
  ] as const) {
    const r = fake(url, 200, navigation);
    await handle(r.route);
    assert.deepEqual(r.did, ["abort blockedbyclient"], url);
  }
  assert.deepEqual(redirects, []);
  // A redirect in the rule (the portal's 303 to its sign-in): fetched without following, then aborted and reported.
  for (const status of [301, 302, 303, 307, 308]) {
    const r = fake("http://127.0.0.1:8082/v/reset-host-poisoning/naive/invoices", status);
    await handle(r.route);
    assert.deepEqual(r.did, ["fetch maxRedirects=0", "abort blockedbyclient"], String(status));
  }
  assert.equal(redirects.length, 5);
});

test("A05: erik-plays-attacker-game opens Erik's prize pages only, never the build views or another decoy", () => {
  const spec = VICTIM_ACTIONS["erik-plays-attacker-game"];
  assert.equal(spec.who, "erik.lund");
  assert.equal(spec.target, "portal");
  assert.equal(spec.label, "Erik, signed in to the portal, plays the attacker's prize game");
  for (const yes of ["csrf/prize", "csrf/prize-overview"]) assert.match(yes, spec.path, yes);
  for (const no of ["csrf/prize-reveal", "csrf/prize-overview-reveal", "csrf/sharing", "csrf/cors-account", "csrf/prize/vulnerable", "csrf/prizex", "phish/prize", "csrf/prize-overview-x"]) {
    assert.doesNotMatch(no, spec.path, no);
  }
  assert.equal(attackerPageUrl(8091, "csrf/prize", "naive", "erik-plays-attacker-game"), "http://127.0.0.1:8091/csrf/prize/naive");
  assert.equal(attackerPageUrl(8091, "csrf/prize-overview", "fixed", "erik-plays-attacker-game"), "http://127.0.0.1:8091/csrf/prize-overview/fixed");
  for (const no of ["csrf/prize-reveal", "csrf/sharing", "csrf/einvoice"]) assert.throws(() => attackerPageUrl(8091, no, "vulnerable", "erik-plays-attacker-game"), RunError, no);
  assert.deepEqual(parseRun({ action: "erik-plays-attacker-game", path: "csrf/prize", variant: "clickjacking", mode: "vulnerable" }), {
    action: "erik-plays-attacker-game",
    path: "csrf/prize",
    variant: "clickjacking",
    mode: "vulnerable",
  });
  for (const body of [
    { action: "erik-plays-attacker-game", variant: "clickjacking", mode: "vulnerable" },
    { action: "erik-plays-attacker-game", path: "csrf/prize-reveal", variant: "clickjacking", mode: "vulnerable" },
    { action: "erik-plays-attacker-game", path: "csrf/sharing", variant: "clickjacking", mode: "vulnerable" },
  ]) {
    assert.throws(() => parseRun(body), RunError, JSON.stringify(body));
  }
});

// A09 secrets-in-logs (R8, T1 spike 4): erik-opens-reset-link asks for his own reset link, finds the new mail for the
// lesson's mode in his mailbox and clicks it, then stops (the token stays live). The link rule is the A04 one, keyed by
// the action's own lesson (RESET_LESSONS): only that lesson's pages for the run's mode and the portal's /static/ for a
// page's subresources. The collector is never in it for this action, not even /oob/.
test("A09: erik-opens-reset-link takes no path, is the portal's, and belongs to secrets-in-logs", () => {
  const spec = VICTIM_ACTIONS["erik-opens-reset-link"];
  assert.equal(spec.who, "erik.lund");
  assert.equal(spec.target, "portal");
  assert.equal(spec.path, null);
  assert.equal(spec.label, "Erik asks for a reset link and opens it");
  assert.deepEqual(parseVictimCommand("erik-opens-reset-link"), { action: "erik-opens-reset-link" });
  for (const text of ["erik-opens-reset-link reset", "erik-opens-reset-link loot/oob", "erik-opens-reset-link reset/choose?token=ab"]) {
    assert.throws(() => parseVictimCommand(text), VictimCommandError, text);
  }
  assert.deepEqual(RESET_LESSONS, { "erik-opens-reset-mail": "reset-host-poisoning", "erik-opens-reset-link": "secrets-in-logs" });
  assert.deepEqual(parseRun({ action: "erik-opens-reset-link", variant: "secrets-in-logs", mode: "naive" }), { action: "erik-opens-reset-link", variant: "secrets-in-logs", mode: "naive" });
  // Each reset action runs only for its own lesson.
  for (const body of [
    { action: "erik-opens-reset-link", variant: "reset-host-poisoning", mode: "naive" },
    { action: "erik-opens-reset-link", variant: "predictable-reset-token", mode: "naive" },
    { action: "erik-opens-reset-mail", variant: "secrets-in-logs", mode: "naive" },
    { action: "erik-opens-reset-link", path: "reset", variant: "secrets-in-logs", mode: "naive" },
  ]) {
    assert.throws(() => parseRun(body), RunError, JSON.stringify(body));
  }
});

test("A09: the reset link is followed only to secrets-in-logs' own pages for the run's mode, never the collector", () => {
  const A = "erik-opens-reset-link";
  const ok = "http://127.0.0.1:8082/v/secrets-in-logs/naive/reset/choose?token=" + "ab".repeat(32);
  assert.equal(resetMailLink(ok, PORTS, "naive", A), ok);
  for (const no of [
    // Another lesson's pages, A04's included, and another mode's.
    "http://127.0.0.1:8082/v/reset-host-poisoning/naive/reset/choose?token=ab",
    "http://127.0.0.1:8082/v/predictable-reset-token/naive/reset/choose?token=ab",
    "http://127.0.0.1:8082/v/secrets-in-logs/fixed/reset/choose?token=ab",
    "http://127.0.0.1:8082/v/secrets-in-logs/naive/../../token-in-localstorage/naive/help",
    "http://127.0.0.1:8082/v/secrets-in-logs/naive/%2e%2e/%2e%2e/token-in-localstorage/naive/help",
    "http://127.0.0.1:8082/v/token-in-localstorage/naive/help#q=/v/secrets-in-logs/naive/reset/choose",
    "http://127.0.0.1:8082/v/secrets-in-logs/naivex/reset/choose",
    "http://127.0.0.1:8082/static/nordvik.css",
    // The collector: not even its /oob/ log (A04's exception), and never its loot.
    "http://127.0.0.1:8091/oob/naive/v/secrets-in-logs/naive/reset/choose?token=ab",
    "http://127.0.0.1:8082@127.0.0.1:8091/oob/naive/v/secrets-in-logs/naive/reset/choose",
    "http://127.0.0.1:8091/loot/oob/naive",
    "http://127.0.0.1:8082@127.0.0.1:8091/loot/oob/naive",
    "http://10.68.0.12:3000/v/secrets-in-logs/naive/reset/choose?token=ab",
    "http://localhost:8082/v/secrets-in-logs/naive/reset/choose?token=ab",
    "javascript:alert(1)",
    "",
  ]) {
    assert.throws(() => resetMailLink(no, PORTS, "naive", A), (err: unknown) => err instanceof RunError && err.message === "the link leaves the lab", no);
  }
  // A04's rule is unchanged by default: its own pages and the collector's /oob/, never secrets-in-logs'.
  assert.equal(resetMailLink("http://127.0.0.1:8091/oob/naive/x", PORTS, "naive"), "http://127.0.0.1:8091/oob/naive/x");
  assert.throws(() => resetMailLink(ok, PORTS, "naive"), RunError);
  assert.throws(() => resetMailLink(ok, PORTS, "naive", "erik-opens-reset-mail"), RunError);
});

test("A09: while the reset link opens, only the lesson's pages and the portal's /static/ subresources are fetched", async () => {
  const did: string[] = [];
  const fake = (url: string, navigation = true) => ({
    request: () => ({ url: () => url, isNavigationRequest: () => navigation }),
    abort: async (code?: string) => void did.push(`abort ${url} ${code}`),
    fetch: async () => ({ status: () => 200 }),
    fulfill: async () => void did.push(`fulfill ${url}`),
  });
  const handle = resetLinkRoute(PORTS, "fixed", () => {}, "erik-opens-reset-link");
  const page = "http://127.0.0.1:8082/v/secrets-in-logs/fixed/reset/choose?token=ab";
  await handle(fake(page));
  await handle(fake("http://127.0.0.1:8082/static/nordvik.css", false));
  await handle(fake("http://127.0.0.1:8091/oob/fixed/x"));
  await handle(fake("http://127.0.0.1:8082/v/reset-host-poisoning/fixed/reset/choose?token=ab"));
  assert.deepEqual(did, [
    `fulfill ${page}`,
    "fulfill http://127.0.0.1:8082/static/nordvik.css",
    "abort http://127.0.0.1:8091/oob/fixed/x blockedbyclient",
    "abort http://127.0.0.1:8082/v/reset-host-poisoning/fixed/reset/choose?token=ab blockedbyclient",
  ]);
});

test("A09: the bot looks for the new reset mail for about 5 s, and with none answers 'no reset mail for this mode'", async () => {
  // A clock and a sleep of its own, so the test takes no time: the probe never finds a mail.
  let now = 0;
  let probes = 0;
  const clock = { now: () => now, sleep: async (ms: number) => void (now += ms) };
  const none = waitForResetMail(async () => (probes++, undefined), { budgetMs: RESET_MAIL_WAIT_MS, everyMs: 250, ...clock });
  await assert.rejects(none, (err: unknown) => err instanceof RunError && err.message === "no reset mail for this mode");
  assert.equal(RESET_MAIL_WAIT_MS, 5000);
  assert.ok(probes >= 20 && probes <= 22, String(probes));
  // A mail that arrives on the third look is taken then.
  now = 0;
  let looks = 0;
  const found = await waitForResetMail(async () => (++looks === 3 ? "the link" : undefined), { budgetMs: 5000, everyMs: 250, ...clock });
  assert.equal(found, "the link");
  assert.equal(looks, 3);
});

// LLM05 chat-reply-xss (P-F6): the admin signs in to the portal's back office and opens the lesson's Chat review, whose
// page runs whatever Fjord's reply holds. The action has its own URL rule: the lesson's own pages for the run's mode,
// the portal's /static/ for a page's subresources, and the collector's /oob/<mode>/ for the page's own requests (the
// payload's beacon), never as a page; nothing else, and no redirect is followed.
test("LLM05: admin-reviews-chats takes no path, is the portal's admin, and belongs to chat-reply-xss", () => {
  const spec = VICTIM_ACTIONS["admin-reviews-chats"];
  assert.equal(spec.who, "admin");
  assert.equal(spec.target, "portal");
  assert.equal(spec.path, null);
  assert.equal(spec.label, "Nordvik's staff open Chat review in the back office");
  assert.deepEqual(parseVictimCommand("admin-reviews-chats"), { action: "admin-reviews-chats" });
  for (const text of ["admin-reviews-chats office/chats", "admin-reviews-chats loot/oob"]) assert.throws(() => parseVictimCommand(text), VictimCommandError, text);
  assert.equal(CHAT_REVIEW_LESSON, "chat-reply-xss");
  assert.deepEqual(parseRun({ action: "admin-reviews-chats", variant: "chat-reply-xss", mode: "naive" }), { action: "admin-reviews-chats", variant: "chat-reply-xss", mode: "naive" });
  for (const body of [
    { action: "admin-reviews-chats", variant: "system-prompt-secret", mode: "naive" },
    { action: "admin-reviews-chats", variant: "token-in-localstorage", mode: "vulnerable" },
    { action: "admin-reviews-chats", path: "office/chats", variant: "chat-reply-xss", mode: "naive" },
  ]) {
    assert.throws(() => parseRun(body), RunError, JSON.stringify(body));
  }
  assert.equal(chatReviewUrl(modeBase(8082, "chat-reply-xss", "fixed")), "http://127.0.0.1:8082/v/chat-reply-xss/fixed/office/chats");
});

test("LLM05: while Chat review opens, only the lesson's pages, the portal's /static/ and the collector's /oob/<mode>/ are fetched", async () => {
  const fake = (url: string, navigation: boolean, status = 200) => {
    const did: string[] = [];
    const route = {
      request: () => ({ url: () => url, isNavigationRequest: () => navigation }),
      abort: async (code?: string) => void did.push(`abort ${code}`),
      fetch: async (o: { maxRedirects: number }) => (did.push(`fetch maxRedirects=${o.maxRedirects}`), { status: () => status }),
      fulfill: async (o: { response: { status(): number } }) => void did.push(`fulfill ${o.response.status()}`),
    };
    return { route, did };
  };
  const redirects: string[] = [];
  const handle = chatReviewRoute(PORTS, "vulnerable", (from) => redirects.push(from));
  for (const [url, navigation] of [
    ["http://127.0.0.1:8082/v/chat-reply-xss/vulnerable/office/chats", true],
    // The img payload's failing source, relative to the page.
    ["http://127.0.0.1:8082/v/chat-reply-xss/vulnerable/office/x", false],
    ["http://127.0.0.1:8082/static/nordvik.css", false],
    ["http://127.0.0.1:8082/static/frame.js", false],
    ["http://127.0.0.1:8091/oob/vulnerable/?d=Customer%09E-mail", false],
  ] as const) {
    const r = fake(url, navigation);
    await handle(r.route);
    assert.deepEqual(r.did, ["fetch maxRedirects=0", "fulfill 200"], url);
  }
  for (const [url, navigation] of [
    // The beacon as a page, another mode's callbacks, the collector's loot and log, its pages.
    ["http://127.0.0.1:8091/oob/vulnerable/?d=x", true],
    ["http://127.0.0.1:8091/oob/naive/?d=x", false],
    ["http://127.0.0.1:8091/loot/oob/vulnerable", false],
    ["http://127.0.0.1:8091/log.txt", false],
    ["http://127.0.0.1:8091/phish/refund/vulnerable", true],
    // Another mode's or another lesson's portal pages, /static/ as a page, another target, a userinfo trick.
    ["http://127.0.0.1:8082/v/chat-reply-xss/naive/office/chats", true],
    ["http://127.0.0.1:8082/v/token-in-localstorage/vulnerable/help", false],
    ["http://127.0.0.1:8082/static/a02/help.js", true],
    ["http://127.0.0.1:8082/app/login", false],
    ["http://127.0.0.1:8081/v/chat-reply-xss/vulnerable/office/chats", true],
    ["http://127.0.0.1:8082@evil.example/v/chat-reply-xss/vulnerable/office/chats", true],
    ["https://evil.example/?d=x", false],
  ] as const) {
    const r = fake(url, navigation);
    await handle(r.route);
    assert.deepEqual(r.did, ["abort blockedbyclient"], url);
  }
  assert.deepEqual(redirects, []);
  // Chat review redirecting (the session lost: a 303 to the sign-in) is never followed.
  const r = fake("http://127.0.0.1:8082/v/chat-reply-xss/vulnerable/office/chats", true, 303);
  await handle(r.route);
  assert.deepEqual(r.did, ["fetch maxRedirects=0", "abort blockedbyclient"]);
  assert.deepEqual(redirects, ["http://127.0.0.1:8082/v/chat-reply-xss/vulnerable/office/chats"]);
});
