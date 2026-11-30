import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, compose, demoFences, getPage, getQuery, readTrace } from "./helpers.ts";

// cmdi-append: IT's Network check pastes the host into `ping … <host>` and runs it in a shell.

const page = (mode: string) => `${ORIGINS.intranet}/v/cmdi-append/${mode}/it/network`;
const ping = (mode: string, host: string) => getQuery(page(mode), { host });

const UID = "uid=33(www-data) gid=33(www-data) groups=33(www-data)";
const REFUSED_NAIVE = /That host name contains characters we don(&#039;|')t allow\./;
const REFUSED_FIXED = "Enter a host name or an IPv4 address.";
const UNCHECKABLE = /We couldn(&#039;|')t check that host\./;
const REPLIES = /64 bytes from 10\.68\.0\.11: icmp_seq=1[\s\S]*64 bytes from 10\.68\.0\.11: icmp_seq=2/;

/** ping's error for a name it can't resolve: on the internal network Docker's DNS can't forward the lookup. */
const UNRESOLVED = (name: string) => new RegExp(`ping: ${name}: (Temporary failure in name resolution|Name or service not known)`);

const PAYLOADS = ["10.68.0.11; id", "10.68.0.11 && hostname", "x | id", "$(id -un)", "10.68.0.11\nid"];

test("ping works unprivileged in the intranet", async () => {
  const r = await compose("exec", "-T", "intranet", "ping", "-c", "1", "-W", "1", "10.68.0.11");
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const mode = await compose("exec", "-T", "intranet", "stat", "-c", "%a", "/usr/bin/ping");
  assert.equal(mode.stdout.trim(), "755", "no setuid bit");
  const caps = await compose("exec", "-T", "intranet", "sh", "-c", "command -v getcap >/dev/null && getcap /usr/bin/ping || true");
  assert.equal(caps.stdout.trim(), "", "no file capabilities");
});

test("every mode: the form, the known hosts, and two ping replies from the shop", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const form = await getQuery(page(mode), {});
    assert.equal(form.status, 200, mode);
    assert.match(form.text, /<h1>Network check<\/h1>/, mode);
    assert.match(form.text, /<form[^>]* autocomplete="off"/, mode);
    assert.match(form.text, /<input name="host" placeholder="10\.68\.0\.11"[^>]*data-1p-ignore/, mode);
    assert.match(form.text, /10\.68\.0\.12/, mode);
    assert.match(form.text, /aria-current="page">Network check</, mode);
    assert.doesNotMatch(form.text, /class="output"/, mode);
    const r = await ping(mode, "10.68.0.11");
    assert.equal(r.status, 200, mode);
    assert.match(r.text, REPLIES, mode);
    assert.doesNotMatch(r.text, /uid=/, mode);
    const other = await getPage(`${ORIGINS.intranet}/v/cmdi-append/${mode}/it/logs?host=10.68.0.11;id`);
    assert.equal(other.status, 404, `${mode}: the mode mounts only the network check`);
    assert.doesNotMatch(other.text, /uid=/, mode);
  }
});

test("every mode posts a finished line", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    assert.equal((await ping(mode, "10.68.0.11")).status, 200, mode);
    const e = await readTrace("cmdi-append", (x) => x["kind"] === "shell" && x["mode"] === mode && /^finished after \d+\.\d s \(exit status 0\)$/.test(String(x["detail"])));
    assert.equal(e["service"], "intranet", mode);
  }
});

test("vulnerable: a semicolon appends a command", async () => {
  const r = await ping("vulnerable", "10.68.0.11; id");
  assert.equal(r.status, 200);
  assert.match(r.text, REPLIES);
  assert.ok(r.text.includes(UID), r.text);
  const event = await readTrace("cmdi-append", (e) => e["kind"] === "shell" && e["mode"] === "vulnerable" && e["detail"] === "ping -c 2 -W 1 10.68.0.11; id 2>&1");
  assert.equal(event["service"], "intranet");
});

test("vulnerable: &&, | and $( ) each run", async () => {
  const name = (await compose("exec", "-T", "intranet", "hostname")).stdout.trim();
  assert.ok(name.length > 0);
  const and = await ping("vulnerable", "10.68.0.11 && hostname");
  assert.match(and.text, REPLIES, "&&: ping first");
  assert.ok(and.text.includes(`\n${name}</pre>`), `&&: hostname ${name} printed last`);
  const pipe = await ping("vulnerable", "x | id");
  assert.ok(pipe.text.includes(UID), "|: id printed");
  const sub = await ping("vulnerable", "$(id -un)");
  assert.match(sub.text, UNRESOLVED("www-data"), "$( ): the output is in ping's error");
});

test("naive: separators are refused, but $( ) and a newline run", async () => {
  for (const host of ["10.68.0.11; id", "10.68.0.11 && hostname", "x | id"]) {
    const r = await ping("naive", host);
    assert.equal(r.status, 400, host);
    assert.match(r.text, REFUSED_NAIVE, host);
    assert.doesNotMatch(r.text, /uid=|class="output"/, host);
  }
  const sub = await ping("naive", "$(id -un)");
  assert.match(sub.text, UNRESOLVED("www-data"));
  const nl = await ping("naive", "10.68.0.11\nid");
  assert.match(nl.text, REPLIES);
  assert.ok(nl.text.includes(UID), nl.text);
  await readTrace("cmdi-append", (e) => e["kind"] === "shell" && e["mode"] === "naive" && e["detail"] === "ping -c 2 -W 1 10.68.0.11\nid 2>&1");
});

test("fixed: validation refuses every payload and ping runs without a shell", async () => {
  for (const host of [...PAYLOADS, "10.68.0.11\n", "-c 1 10.68.0.11", ""]) {
    const r = await ping("fixed", host);
    if (host === "") {
      assert.equal(r.status, 200, "an empty host shows the form");
      assert.doesNotMatch(r.text, /class="output"/);
      continue;
    }
    assert.equal(r.status, 400, JSON.stringify(host));
    assert.ok(r.text.includes(REFUSED_FIXED), JSON.stringify(host));
    assert.doesNotMatch(r.text, /uid=|class="output"/, JSON.stringify(host));
  }
  const odd = await getPage(`${page("fixed")}?host[]=x`);
  assert.equal(odd.status, 400, "a non-string host is refused");
  const fail = await ping("fixed", "nohost");
  assert.equal(fail.status, 200);
  assert.match(fail.text, UNRESOLVED("nohost"));
  const ok = await ping("fixed", "10.68.0.11");
  assert.match(ok.text, REPLIES);
  await readTrace("cmdi-append", (e) => e["kind"] === "shell" && e["mode"] === "fixed" && e["detail"] === "ping -c 2 -W 1 -- 10.68.0.11 (no shell)");
});

test("vulnerable and naive: a host with a NUL byte is the Network check page with a message, not a bare 500", async () => {
  for (const mode of ["vulnerable", "naive"]) {
    const r = await ping(mode, "10.68.0.11\0; id");
    assert.equal(r.status, 400, mode);
    assert.match(r.text, /<h1>Network check<\/h1>/, mode);
    assert.match(r.text, UNCHECKABLE, mode);
    assert.doesNotMatch(r.text, /uid=|class="output"/, mode);
  }
});

test("the output is escaped and keeps only the last 14 lines", async () => {
  const r = await ping("vulnerable", "x; seq 1 30; echo '<b>bold</b>'");
  const out = /<pre class="output">([\s\S]*?)<\/pre>/.exec(r.text)?.[1] ?? "";
  const lines = out.replace(/\n$/, "").split("\n");
  assert.equal(lines.length, 14, out);
  assert.equal(lines.at(-1), "&lt;b&gt;bold&lt;/b&gt;");
  assert.equal(lines[0], "18");
});

test("the lesson's Demo is the Victim pane only: its payloads are the ones these tests send", async () => {
  const lesson = "A03/command-injection/appending.md";
  assert.deepEqual(await demoFences(lesson), [], "no attacker-terminal step");
  assert.deepEqual(await demoFences(lesson, "victim"), ["10.68.0.11; id", "$(id -un)", "10.68.0.11; id", "$(id -un)", "10.68.0.11; id"]);
  assert.deepEqual(await demoFences(lesson, "victim-link"), ["it/network?host=10.68.0.11%0aid"]);
  // The two separators the lesson names in one sentence print their own command's output.
  assert.match((await ping("vulnerable", "x | id")).text, /uid=33\(www-data\)/);
  assert.doesNotMatch((await ping("vulnerable", "10.68.0.11 && hostname")).text, /class="alert"/);
});

