// A06 shellshock-cgi: the Fjordstore NAS-2400's admin console on the intranet. Its status panel is a Bash CGI run by
// mod_cgi, which puts every request header into the script's environment. The three mode files are the same script
// with another shebang: Vulnerable runs the firmware's GNU Bash 4.3 with no patches, Naive 4.3.26 (the September 2014
// hotfix, patches 001 to 026), Fixed the image's maintained /bin/bash. The browser cannot set User-Agent, so the
// attacker's terminal is the tool and its output the evidence; a06-components.spec.ts checks the console's panel.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { a06Base, closeTraceCursors, compose, demoFences, getPage, inAttacker, traceCursor } from "./helpers.ts";
import {
  SHELLSHOCK_CGI,
  SHELLSHOCK_COMMANDS,
  SHELLSHOCK_CVES,
  SHELLSHOCK_HR_FILES,
  SHELLSHOCK_ID,
  SHELLSHOCK_PAYLOADS,
  SHELLSHOCK_RUNS,
  SHELLSHOCK_STATUS,
  SHELLSHOCK_VERSIONS,
} from "./a06-payloads.ts";

const ID = "shellshock-cgi";
const LESSON = "A06/appliance-firmware/nas-shellshock.md";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
type Payload = keyof typeof SHELLSHOCK_PAYLOADS;
const base = (mode: Mode) => a06Base(ID, mode);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

afterEach(closeTraceCursors);

const vulncheck = (mode: Mode) => `/opt/tools/vulncheck.py ${SHELLSHOCK_CGI(mode)}`;
const curl = (payload: Payload, command: "id" | "ls", mode: Mode) => `curl -s -A '${SHELLSHOCK_PAYLOADS[payload](SHELLSHOCK_COMMANDS[payload][command])}' ${SHELLSHOCK_CGI(mode)}`;

/** Runs one command in the attacker box and returns what it printed (a 10 s bound, as every terminal fence). */
async function attacker(line: string): Promise<string> {
  const r = await inAttacker([line], 10_000);
  assert.equal(r.code, 0, `${line}: ${r.stderr}`);
  return r.stdout;
}

/** The status script's normal answer: its own lines, with the mode's Bash and the volumes. */
function normalStatus(body: string, mode: Mode, what: string): void {
  const lines = body.split("\n");
  assert.equal(lines[0], SHELLSHOCK_STATUS, `${what}: the status comes first: ${body}`);
  assert.match(body, new RegExp(`^Shell: GNU bash ${esc(SHELLSHOCK_VERSIONS[mode])}${mode === "fixed" ? "\\d+\\.\\d+" : ""}$`, "m"), `${what}: ${body}`);
  assert.match(body, /^Up \d+ days, \d+ hours$/m, `${what}: ${body}`);
  assert.match(body, /^Volume 1 /m, `${what}: the volumes`);
  assert.doesNotMatch(body, /uid=\d+/, `${what}: no command ran`);
}

test("the lesson's fences are the brief's: vulncheck first, the console, then the payloads per part", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["status"]);
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), [
    vulncheck("vulnerable"),
    curl("classic", "id", "vulnerable"),
    curl("classic", "ls", "vulnerable"),
    vulncheck("naive"),
    curl("classic", "id", "naive"),
    curl("cve6278", "id", "naive"),
    curl("cve6278", "ls", "naive"),
    vulncheck("fixed"),
    curl("classic", "id", "fixed"),
    curl("cve6278", "id", "fixed"),
  ]);
});

test("vulncheck reads each mode's Bash from the status script's own line and lists the snapshot's CVEs for it", async () => {
  for (const mode of MODES) {
    const out = await attacker(vulncheck(mode));
    assert.match(out, new RegExp(`^bash ${esc(SHELLSHOCK_VERSIONS[mode])}[\\d.]* {2}\\(page\\)$`, "m"), `${mode}: ${out}`);
    const found = [...out.matchAll(/^ {2}(CVE-\d+-\d+) /gm)].map((m) => m[1]);
    assert.deepEqual(found, [...SHELLSHOCK_CVES[mode]], `${mode}: ${out}`);
    if (mode === "fixed") assert.match(out, /^ {2}no known advisories$/m);
  }
});

test("the console page is the vendor's own, with frame.js and the presenter origin, and its panel loads the status script", async () => {
  for (const mode of MODES) {
    const cur = await traceCursor(ID, "intranet", mode);
    const page = await getPage(`${base(mode)}status`);
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:8080">/, mode);
    assert.match(page.text, /<title>Fjordstore NAS-2400 · Administration<\/title>/, mode);
    assert.match(page.text, /<script src="\/static\/frame\.js" defer><\/script>/, mode);
    assert.match(page.text, /<script src="\/static\/fjordstore\.js" defer><\/script>/, mode);
    assert.match(page.text, /<link rel="stylesheet" href="\/static\/fjordstore\.css">/, mode);
    assert.match(page.text, /<pre class="fs-status" data-status="cgi-bin\/status\.cgi"/, mode);
    assert.match(page.text, /Fjordstore OS/, `${mode}: the footer`);
    assert.doesNotMatch(page.text, /<nav class="sidebar"/, `${mode}: not the intranet's layout`);
    assert.doesNotMatch(page.text, /<script>|\son[a-z]+=/i, `${mode}: no inline script or handler`);
    const event = await cur.next((e) => e["mode"] === mode && e["kind"] === "note" && e["detail"] === "nas: console opened");
    assert.equal(event["service"], "intranet");
    // The browser's own request, with an ordinary User-Agent: the normal status as text.
    const res = await fetch(`${base(mode)}cgi-bin/status.cgi`, { signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 200, mode);
    assert.match(res.headers.get("content-type") ?? "", /^text\/plain; charset=utf-8$/, mode);
    normalStatus(await res.text(), mode, `${mode}, the browser`);
  }
  for (const [path, what] of [["static/fjordstore.js", /javascript/], ["static/fjordstore.css", /css/]] as const) {
    const res = await fetch(`${base("vulnerable").replace(/\/v\/.*$/, "/")}${path}`, { signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get("content-type") ?? "", what, path);
  }
});

test("vulnerable: the status page shows GNU bash 4.3.0; the classic payload's body is id's output, and the ls lists the HR share", async () => {
  normalStatus(await attacker(`curl -s ${SHELLSHOCK_CGI("vulnerable")}`), "vulnerable", "plain");
  const id = await attacker(curl("classic", "id", "vulnerable"));
  assert.ok(id.startsWith(SHELLSHOCK_ID), id);
  const ls = await attacker(curl("classic", "ls", "vulnerable"));
  assert.match(ls, /^total \d+$/m, ls);
  // Backups of realistic sizes (tens of MB) from 2021, as a NAS share holds them.
  for (const file of SHELLSHOCK_HR_FILES) assert.match(ls, new RegExp(`^-rw-r----- 1 www-data www-data \\d{8} [A-Z][a-z]{2} [ \\d]\\d {2}2021 ${esc(file)}$`, "m"), `${file}: ${ls}`);
  // The other form runs here too: 4.3.0 has none of the patches.
  assert.ok((await attacker(curl("cve6278", "id", "vulnerable"))).startsWith(SHELLSHOCK_ID));
});

test("a command that hangs ends with the script's 10 s CGI timeout (lab plumbing, not the lesson)", async () => {
  const line = `curl -s -m 40 -o /dev/null -w '%{time_total}' -A '${SHELLSHOCK_PAYLOADS.classic("/usr/bin/sleep 30")}' ${SHELLSHOCK_CGI("vulnerable")}`;
  const seconds = Number((await inAttacker([line], 45_000)).stdout.trim());
  assert.ok(seconds >= 9 && seconds <= 12, `answered after ${seconds} s`);
  // mod_cgi kills the script's shell; a command it started lives on as an orphan until it ends by itself (here the
  // sleep's 30 s), inside the intranet's process bound, as an A03 command injection's would.
  const left = await compose("exec", "-T", "intranet", "sh", "-c", "sleep 1; for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline; echo; done 2>/dev/null | grep -c '^/opt/bash-' || true");
  assert.equal(left.stdout.trim(), "0", "the CGI's shell is gone");
});

test("the HR share's backups are sparse: tens of MB each, no blocks used (the image holds none of it)", async () => {
  const r = await compose("exec", "-T", "intranet", "sh", "-c", "readlink /var/www/data/fjordstore/shares; stat -c '%s %b' /var/www/data/fjordstore/shares/hr/*");
  const [target, ...files] = r.stdout.trim().split("\n");
  assert.equal(target, "/tmp/fjordstore/shares");
  assert.equal(files.length, SHELLSHOCK_HR_FILES.length, r.stdout);
  for (const f of files) {
    const [size, blocks] = f.split(" ").map(Number);
    assert.ok(size! >= 10_000_000 && size! < 100_000_000, f);
    assert.equal(blocks, 0, `${f}: sparse`);
  }
});

test("naive: the classic payload returns the status first; the CVE-2014-6278 payload returns id's output", async () => {
  normalStatus(await attacker(`curl -s ${SHELLSHOCK_CGI("naive")}`), "naive", "plain");
  normalStatus(await attacker(curl("classic", "id", "naive")), "naive", "classic");
  const id = await attacker(curl("cve6278", "id", "naive"));
  assert.ok(id.startsWith(SHELLSHOCK_ID), id);
  const ls = await attacker(curl("cve6278", "ls", "naive"));
  for (const file of SHELLSHOCK_HR_FILES) assert.ok(ls.includes(file), `${file}: ${ls}`);
});

test("fixed: both payloads return the normal status, which lists Volume 1", async () => {
  normalStatus(await attacker(`curl -s ${SHELLSHOCK_CGI("fixed")}`), "fixed", "plain");
  for (const payload of ["classic", "cve6278"] as const) {
    for (const command of ["id", "ls"] as const) normalStatus(await attacker(curl(payload, command, "fixed")), "fixed", `${payload} ${command}`);
  }
});

test("every mode does what the payload table says with every payload", async () => {
  for (const mode of MODES) {
    for (const payload of ["classic", "cve6278"] as const) {
      const body = await attacker(curl(payload, "id", mode));
      if (SHELLSHOCK_RUNS[mode][payload]) assert.ok(body.startsWith(SHELLSHOCK_ID), `${mode} ${payload}: ${body}`);
      else normalStatus(body, mode, `${mode} ${payload}`);
    }
  }
});

test("only the three CGI paths execute: any other path, name or mode is the front controller's 404", async () => {
  const ua = SHELLSHOCK_PAYLOADS.classic(SHELLSHOCK_COMMANDS.classic.id);
  const paths = [
    "/v/shellshock-cgi/vulnerable/cgi-bin/status.cgi/x",
    "/v/shellshock-cgi/vulnerable/cgi-bin/status.cgi.bak",
    "/v/shellshock-cgi/vulnerable/cgi-bin/vulnerable.cgi",
    "/v/shellshock-cgi/vulnerable/cgi-bin/naive.cgi",
    "/v/shellshock-cgi/vulnerable/cgi-bin/STATUS.cgi",
    "/v/shellshock-cgi/vulnerable/status.cgi",
    "/v/shellshock-cgi/vulnerable/cgi-bin/",
    "/v/shellshock-cgi/vulnerable/nas.php",
    "/v/shellshock-cgi/other/cgi-bin/status.cgi",
    "/v/exposed-git/vulnerable/cgi-bin/status.cgi",
    "/v/cmdi-append/vulnerable/cgi-bin/status.cgi",
    "/cgi-bin/status.cgi",
    "/cgi-bin/vulnerable.cgi",
    "/src/variants/shellshock-cgi/vulnerable.cgi",
    "/var/www/src/variants/shellshock-cgi/vulnerable.cgi",
  ];
  for (const path of paths) {
    const out = await attacker(`curl -s -A '${ua}' -o /tmp/shellshock-body -w '%{http_code}' http://10.68.0.13:8080${path}; echo; cat /tmp/shellshock-body; rm -f /tmp/shellshock-body`);
    const [status, ...body] = out.split("\n");
    assert.ok(status === "404" || status === "403", `${path}: ${status}`);
    const text = body.join("\n");
    assert.doesNotMatch(text, /uid=\d+/, `${path}: ran a command`);
    assert.doesNotMatch(text, /Fjordstore NAS-2400 · status|#!\/|BASH_VERSION/, `${path}: ran or showed a script`);
  }
});

test("/bin/bash is the image's 5.x, the old builds are root's and read-only, and nothing but the two CGIs names them", async () => {
  const exec = (...args: string[]) => compose("exec", "-T", "intranet", ...args);
  const bash = await exec("/bin/bash", "--version");
  assert.match(bash.stdout, /^GNU bash, version 5\.\d+\.\d+/, bash.stdout);
  // PHP's shell_exec and exec run /bin/sh, the base image's dash: no PHP lesson's command runs on an old Bash.
  const sh = await exec("php", "-r", 'echo trim((string) shell_exec("readlink /proc/\\$\\$/exe"));');
  assert.equal(sh.stdout, "/usr/bin/dash", sh.stderr);
  const path = await exec("sh", "-c", 'printf %s "$PATH"');
  assert.doesNotMatch(path.stdout, /\/opt\/bash/, path.stdout);
  for (const v of ["4.3.0", "4.3.26"]) {
    const version = await exec(`/opt/bash-${v}/bin/bash`, "--version");
    assert.match(version.stdout, new RegExp(`^GNU bash, version ${esc(v)}\\(1\\)-release`), version.stdout);
    const stat = await exec("stat", "-c", "%a %U %G %n", `/opt/bash-${v}`, `/opt/bash-${v}/bin`, `/opt/bash-${v}/bin/bash`);
    assert.deepEqual(stat.stdout.trim().split("\n"), [`/opt/bash-${v}`, `/opt/bash-${v}/bin`, `/opt/bash-${v}/bin/bash`].map((p) => `555 root root ${p}`));
    const left = await exec("find", `/opt/bash-${v}`, "-mindepth", "1");
    assert.deepEqual(left.stdout.trim().split("\n").sort(), [`/opt/bash-${v}/bin`, `/opt/bash-${v}/bin/bash`], "only the shell is kept");
  }
  const cgis = await exec("stat", "-c", "%a %U %n", ...MODES.map((m) => `/var/www/src/variants/shellshock-cgi/${m}.cgi`));
  assert.deepEqual(cgis.stdout.trim().split("\n"), MODES.map((m) => `555 root /var/www/src/variants/shellshock-cgi/${m}.cgi`));
  const naming = await exec("grep", "-rl", "/opt/bash-", "/var/www", "/etc/apache2", "/usr/local/etc");
  assert.deepEqual(naming.stdout.trim().split("\n").sort(), ["/var/www/src/variants/shellshock-cgi/naive.cgi", "/var/www/src/variants/shellshock-cgi/vulnerable.cgi"]);
  // The CGI runs as the intranet's Apache user, as every intranet lesson does.
  const who = await exec("id", "-un");
  assert.equal(who.stdout.trim(), "www-data");
});
