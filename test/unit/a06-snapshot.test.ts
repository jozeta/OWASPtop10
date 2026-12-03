import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// A06's offline advisory snapshot and vulncheck.py: the data is self-authored in retire.js's shape, the tool reads
// it with the standard library only. The tool fetches the lab's three hosts only, so these tests point its
// allowlist at a loopback server from inside python (the module's own constants, never the environment).

const SNAPSHOT_PATH = new URL("../../attacker/advisories/snapshot.json", import.meta.url).pathname;
const TOOL = new URL("../../attacker/tools/vulncheck.py", import.meta.url).pathname;
const hasPython = spawnSync("python3", ["-I", "-c", "pass"]).status === 0;
const skip = !hasPython && "python3 missing";

interface Vuln { atOrAbove?: string; below: string; identifiers: { CVE: string[]; GHSA?: string[] }; severity: string; summary: string }
interface Snapshot { snapshot: string; sources: string[]; components: Record<string, { extractors: { body: string[]; script: string[]; header: string[] }; vulnerabilities: Vuln[] }> }
const snap = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as Snapshot;
const cves = (name: string) => Object.fromEntries(snap.components[name]!.vulnerabilities.flatMap((v) => v.identifiers.CVE.map((c) => [c, v] as const)));

test("the snapshot names its date and sources, and exactly four components (R1)", () => {
  assert.match(snap.snapshot, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(snap.sources, ["GitHub Advisory Database", "NVD"]);
  assert.deepEqual(Object.keys(snap.components).sort(), ["bash", "imagemagick", "jquery", "lodash"]);
  assert.doesNotMatch(readFileSync(SNAPSHOT_PATH, "utf8"), /log4/i);
});

test("every advisory has a severity, a one-line summary and a CVE", () => {
  for (const [name, c] of Object.entries(snap.components)) {
    for (const v of c.vulnerabilities) {
      assert.match(v.severity, /^(low|medium|high|critical)$/, name);
      assert.ok(v.summary.length > 10 && !v.summary.includes("\n"), name);
      assert.ok(v.identifiers.CVE.length > 0 && v.identifiers.CVE.every((id) => /^CVE-\d{4}-\d{4,}$/.test(id)), name);
    }
  }
});

test("the ranges are the public advisories' ranges", () => {
  const range = (name: string) => Object.fromEntries(Object.entries(cves(name)).map(([id, v]) => [id, [v.atOrAbove ?? null, v.below]]));
  assert.deepEqual(range("jquery"), {
    "CVE-2012-6708": [null, "1.9.0"], "CVE-2015-9251": ["1.4.0", "3.0.0"], "CVE-2019-11358": [null, "3.4.0"],
    "CVE-2020-11022": ["1.2", "3.5.0"], "CVE-2020-11023": ["1.0.3", "3.5.0"],
  });
  assert.deepEqual(range("lodash"), {
    "CVE-2018-3721": [null, "4.17.5"], "CVE-2018-16487": [null, "4.17.11"], "CVE-2019-10744": [null, "4.17.12"],
    "CVE-2020-8203": [null, "4.17.19"], "CVE-2021-23337": [null, "4.17.21"],
  });
  assert.deepEqual(range("bash"), {
    "CVE-2014-6271": [null, "4.3.25"], "CVE-2014-7169": [null, "4.3.26"], "CVE-2014-6277": [null, "4.3.27"],
    "CVE-2014-6278": [null, "4.3.27"], "CVE-2014-7186": [null, "4.3.28"], "CVE-2014-7187": [null, "4.3.28"],
  });
  assert.deepEqual(range("imagemagick"), { "CVE-2022-44268": ["7.1.0-49", "7.1.0-52"], "CVE-2022-44267": ["7.1.0-49", "7.1.0-52"] });
});

test("every extractor compiles in Python's re and has a version group", { skip }, () => {
  const code = [
    "import json, re, sys",
    "snap = json.load(open(sys.argv[1]))",
    "n = 0",
    "for name, c in snap['components'].items():",
    "    for kind, rx in [(k, r) for k, v in c['extractors'].items() for r in v]:",
    "        assert 'version' in re.compile(rx, re.M).groupindex, (name, rx)",
    "        n += 1",
    "print(n)",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-c", code, SNAPSHOT_PATH], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Number(r.stdout) >= 5);
});

interface Out { code: number | null; stdout: string; stderr: string }
const PY = [
  "import importlib.machinery, importlib.util, sys",
  "loader = importlib.machinery.SourceFileLoader('vulncheck', sys.argv[1])",
  "mod = importlib.util.module_from_spec(importlib.util.spec_from_loader('vulncheck', loader)); loader.exec_module(mod)",
  "mod.SNAPSHOT = sys.argv[2]",
  "if sys.argv[3] != '-': mod.ALLOWED = {sys.argv[3]}",
  "mod.main(sys.argv[4:])",
].join("\n");
const check = (host: string, url: string): Promise<Out> => new Promise((resolve) => {
  const p = spawn("python3", ["-I", "-c", PY, TOOL, SNAPSHOT_PATH, host, url], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = ""; let stderr = "";
  p.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
  p.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
  p.on("close", (code) => resolve({ code, stdout, stderr }));
});

async function withServer(routes: Record<string, string>, fn: (base: string, host: string) => Promise<void>) {
  const server = createServer((req, res) => {
    const body = routes[req.url ?? ""];
    if (body === undefined) { res.writeHead(404).end("no"); return; }
    res.writeHead(200, { "content-type": "text/html" }).end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  try { await fn(`http://${host}`, host); } finally { server.close(); }
}
const advisories = (out: string) => out.split("\n").filter((l) => /^ {2}CVE-/.test(l)).map((l) => l.trim().split(/\s+/)[0]).sort();

test("vulncheck.py: jquery-3.4.1.min.js in a page gives exactly CVE-2020-11022 and CVE-2020-11023", { skip }, async () => {
  await withServer({
    "/": '<html><script src="/static/jquery-3.4.1.min.js"></script><script src="http://evil.example/jquery-1.0.0.js"></script></html>',
    "/static/jquery-3.4.1.min.js": "/*! jQuery v3.4.1 | (c) JS Foundation */",
  }, async (base, host) => {
    const r = await check(host, `${base}/`);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(advisories(r.stdout), ["CVE-2020-11022", "CVE-2020-11023"]);
    const lines = r.stdout.trimEnd().split("\n");
    assert.match(lines[0]!, /^jquery 3\.4\.1 {2}\(script \/static\/jquery-3\.4\.1\.min\.js\)$/);
    assert.match(lines[1]!, /^ {2}CVE-2020-1102[23] {2}medium {2}fixed in 3\.5\.0 {2}\S/);
    assert.equal(lines.at(-1), `advisory snapshot of ${snap.snapshot}`);
    assert.doesNotMatch(r.stdout, /1\.0\.0/);
  });
});

test("vulncheck.py: a lodash notice lists four advisories and not CVE-2018-3721", { skip }, async () => {
  await withServer({ "/n.txt": "Third-party notices\nlodash 4.17.10\nCopyright JS Foundation\n" }, async (base, host) => {
    const r = await check(host, `${base}/n.txt`);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(advisories(r.stdout), ["CVE-2018-16487", "CVE-2019-10744", "CVE-2020-8203", "CVE-2021-23337"]);
    assert.match(r.stdout, /^lodash 4\.17\.10 {2}\(page\)$/m);
  });
});

test("vulncheck.py: GNU bash 4.3.26 lists CVE-2014-6277, -6278, -7186 and -7187; Debian's 5.2 has none; ImageMagick compares the -n part", { skip }, async () => {
  await withServer({
    "/s": "Shell: GNU bash 4.3.26\n", "/f": "Shell: GNU bash 5.2.37\n",
    "/a": "ImageMagick 7.1.0-49 Q16\n", "/b": "ImageMagick 7.1.0-52 Q16\n", "/c": "ImageMagick 7.1.2-25 Q16\n",
  }, async (base, host) => {
    assert.deepEqual(advisories((await check(host, `${base}/s`)).stdout), ["CVE-2014-6277", "CVE-2014-6278", "CVE-2014-7186", "CVE-2014-7187"]);
    const fixed = await check(host, `${base}/f`);
    assert.deepEqual(advisories(fixed.stdout), []);
    assert.match(fixed.stdout, /^bash 5\.2\.37 {2}\(page\)\n {2}no known advisories\n/);
    assert.deepEqual(advisories((await check(host, `${base}/a`)).stdout), ["CVE-2022-44267", "CVE-2022-44268"]);
    assert.deepEqual(advisories((await check(host, `${base}/b`)).stdout), []);
    assert.deepEqual(advisories((await check(host, `${base}/c`)).stdout), []);
  });
});

test("vulncheck.py: a page with no component says so, and the exit code is 0", { skip }, async () => {
  await withServer({ "/": "<p>nothing</p>" }, async (base, host) => {
    const r = await check(host, `${base}/`);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, `no known components found\nadvisory snapshot of ${snap.snapshot}\n`);
  });
});

test("vulncheck.py refuses any host but the lab's three, in one line", { skip }, async () => {
  for (const url of ["http://example.com/", "http://127.0.0.1:9/", "https://10.68.0.11:3000/", "http://10.68.0.11:3000@evil.example/"]) {
    const r = await check("-", url);
    assert.notEqual(r.code, 0, url);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr.trim().split("\n").length, 1, r.stderr);
    assert.match(r.stderr, /vulncheck\.py: refusing/);
  }
});

test("vulncheck.py stays within 60 lines (a lesson cats it), isolated, standard library only", () => {
  const text = readFileSync(TOOL, "utf8");
  assert.ok(text.startsWith("#!/usr/bin/python3 -I\n"));
  assert.ok(text.trimEnd().split("\n").length <= 60);
  assert.doesNotMatch(text, /subprocess|os\.system|shell=True|eval\(|exec\(/);
});
