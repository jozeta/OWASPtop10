// A06's image service, the converter (R12, R13, F11): on nordvik at 10.68.0.17:4100 behind the a06 profile. Only the
// portal may convert; every upload is checked before ImageMagick runs (a PNG, at most 1024×1024 and 512 KiB); two
// jobs run at once and the rest wait; /version/<mode> names each mode's ImageMagick; and the service's environment
// holds nothing of the portal's, since a file-read lesson can read /proc/self/environ.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { compose, inAttacker, requireService } from "./helpers.ts";
import { IMAGEMAGICK_VERSIONS } from "./a06-payloads.ts";

const CONVERTER = "http://10.68.0.17:4100";
const MODES = ["vulnerable", "naive", "fixed"] as const;

before(() => requireService("converter"));

// A script for `node -e` in the portal's container (the only CONVERTER_CLIENTS address): it builds a PNG (or another
// body) and posts it to /convert/<mode>, then prints {status, type, text, size}. The bodies are made there, so no
// argument carries half a megabyte.
const POST_SCRIPT = `
const z = require("node:zlib");
const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32BE(data.length, 0); h.write(type, 4, "latin1");
  const c = Buffer.alloc(4); c.writeUInt32BE(z.crc32(Buffer.concat([h.subarray(4), data])), 0); return Buffer.concat([h, data, c]); };
const png = (w, h, extra = []) => { const d = Buffer.alloc(13); d.writeUInt32BE(w, 0); d.writeUInt32BE(h, 4); d[8] = 8;
  const raw = Buffer.alloc((w + 1) * h, 0x80); for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", d), ...extra, chunk("IDAT", z.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]); };
const BODIES = {
  ok: () => png(8, 8),
  big: () => png(1024, 1024),
  oversize: () => png(8, 8, [chunk("tEXt", Buffer.alloc(600 * 1024, 0x41))]),
  wide: () => png(1025, 8),
  notpng: () => Buffer.from("GIF89a not a png"),
  // A whole PNG by its chunks and CRCs (checkPng passes it), whose IDAT is not zlib data: magick fails on it.
  corrupt: () => { const d = Buffer.alloc(13); d.writeUInt32BE(8, 0); d.writeUInt32BE(8, 4); d[8] = 8;
    return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", d), chunk("IDAT", Buffer.from("not zlib data at all, not a picture")), chunk("IEND", Buffer.alloc(0))]); },
  svg: () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="text:/etc/passwd"/></svg>'),
};
const [mode, kind, n] = JSON.parse(process.argv[1]);
Promise.all(Array.from({ length: n }, () => fetch("${CONVERTER}/convert/" + mode, { method: "POST", headers: { "content-type": "image/png" }, body: BODIES[kind]() })
  .then(async (r) => { const b = Buffer.from(await r.arrayBuffer()); return { status: r.status, type: r.headers.get("content-type"), text: r.status === 200 ? "" : b.toString().trim(), size: b.length }; })))
  .then((rs) => { console.log(JSON.stringify(rs)); }, (e) => { console.log(JSON.stringify({ error: String(e) })); process.exit(1); });
`;
interface Posted {
  status: number;
  type: string;
  text: string;
  size: number;
}
async function fromPortal(mode: string, kind: string, n = 1): Promise<Posted[]> {
  const r = await compose("exec", "-T", "portal", "node", "-e", POST_SCRIPT, JSON.stringify([mode, kind, n]));
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout) as Posted[];
}
/** The job counters, from the converter's loopback listener (inside its container only). */
async function jobs(path = "/__jobs", method = "GET"): Promise<{ running: number; waiting: number; started: number; peakRunning: number; peakWaiting: number }> {
  const r = await compose("exec", "-T", "converter", "node", "-e", `fetch("http://127.0.0.1:4100${path}",{method:"${method}"}).then(r=>r.text()).then(t=>console.log(t))`);
  assert.equal(r.code, 0, r.stderr);
  return method === "GET" ? JSON.parse(r.stdout) : (undefined as never);
}
const jobFolders = async () => (await compose("exec", "-T", "converter", "sh", "-c", "ls -A /tmp")).stdout.split("\n").filter((f) => f.startsWith("job-"));

test("/convert/* is refused from the attacker box and from the presenter; /healthz and /version answer anyone on nordvik", async () => {
  const curl = (path: string, opts = "") => inAttacker([`printf x > /tmp/c.png; curl -s -o /tmp/c.out -w '%{http_code}' ${opts} ${CONVERTER}${path}; echo; cat /tmp/c.out; rm -f /tmp/c.png /tmp/c.out`], 10_000);
  for (const mode of MODES) {
    const r = await curl(`/convert/${mode}`, "-H 'Content-Type: image/png' --data-binary @/tmp/c.png");
    assert.equal(r.stdout.split("\n")[0], "403", `attacker ${mode}: ${r.stdout}`);
    assert.match(r.stdout, /^Forbidden$/m);
  }
  const presenter = await compose("exec", "-T", "presenter", "node", "-e", `fetch("${CONVERTER}/convert/vulnerable",{method:"POST",headers:{"content-type":"image/png"},body:"x"}).then(r=>console.log(r.status),e=>console.log(String(e)))`);
  assert.equal(presenter.stdout.trim(), "403", presenter.stdout + presenter.stderr);
  const health = await curl("/healthz");
  assert.deepEqual(health.stdout.split("\n").slice(0, 2), ["200", "ok"]);
  const version = await curl("/version/vulnerable");
  assert.deepEqual(version.stdout.split("\n").slice(0, 2), ["200", "ImageMagick 7.1.0-49"]);
  // The loopback listener's job counters are not on the network address.
  assert.equal((await curl("/__jobs")).stdout.split("\n")[0], "404");
  // The portal, the one client, converts.
  const [ok] = await fromPortal("vulnerable", "ok");
  assert.equal(ok!.status, 200, ok!.text);
  assert.equal(ok!.type, "image/png");
});

test("oversize, oversized-dimension, non-PNG and SVG inputs are refused before magick runs, and no job folder is left", async () => {
  const before = (await jobs()).started;
  const expect: [string, number, string][] = [
    ["oversize", 413, "The image is larger than 512 KiB."],
    ["wide", 400, "The image is larger than 1024×1024 pixels."],
    ["notpng", 400, "That is not a PNG image."],
    ["svg", 400, "That is not a PNG image."],
  ];
  for (const [kind, status, text] of expect) {
    const [r] = await fromPortal("vulnerable", kind);
    assert.equal(r!.status, status, `${kind}: ${r!.text}`);
    assert.equal(r!.text, text, kind);
  }
  assert.equal((await jobs()).started, before, "magick never ran");
  // A 1024×1024 PNG, the largest allowed, converts; its folder is gone afterwards like every job's.
  const [big] = await fromPortal("fixed", "big");
  assert.equal(big!.status, 200, big!.text);
  assert.equal((await jobs()).started, before + 1);
  assert.deepEqual(await jobFolders(), []);
});

test("a PNG that passes the checks but that magick cannot read answers 422, and its job folder is removed", async () => {
  const before = (await jobs()).started;
  for (const mode of ["vulnerable", "fixed"] as const) {
    const [r] = await fromPortal(mode, "corrupt");
    assert.equal(r!.status, 422, `${mode}: ${r!.text}`);
    assert.equal(r!.text, "The image could not be converted.", mode);
  }
  assert.equal((await jobs()).started, before + 2, "magick ran for both");
  assert.deepEqual(await jobFolders(), []);
});

test("/version/<mode> gives the pinned versions, read from each mode's own magick", async () => {
  for (const mode of MODES) {
    const r = await inAttacker([`curl -s ${CONVERTER}/version/${mode}`], 10_000);
    assert.equal(r.stdout, `ImageMagick ${IMAGEMAGICK_VERSIONS[mode]}\n`, mode);
  }
  for (const v of ["7.1.0-49", "7.1.2-25"]) {
    const r = await compose("exec", "-T", "-e", "MAGICK_CONFIGURE_PATH=/opt/converter/policy", "converter", `/opt/imagemagick-${v}/bin/magick`, "-list", "policy");
    assert.match(r.stdout, /Path: \/opt\/converter\/policy\/policy\.xml/, `${v}: ${r.stdout}`);
    assert.match(r.stdout, /name: width\s+value: 1KiP|name: width\s+value: 1024/, `${v}: the lab's width limit`);
  }
  const unknown = await inAttacker([`curl -s -o /dev/null -w '%{http_code}' ${CONVERTER}/version/other`], 10_000);
  assert.equal(unknown.stdout, "404");
});

test("three parallel jobs: two run, and the third waits", async () => {
  await jobs("/__jobs/reset", "POST");
  const rs = await fromPortal("vulnerable", "big", 3);
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200], JSON.stringify(rs));
  const s = await jobs();
  assert.equal(s.peakRunning, 2, JSON.stringify(s));
  assert.ok(s.peakWaiting >= 1, JSON.stringify(s));
  assert.equal(s.running, 0);
  assert.equal(s.waiting, 0);
});

test("the converter's process environment holds no DB_, PORTAL or TRACE value, and its image has no compiler or curl", async () => {
  const env = (await compose("exec", "-T", "converter", "sh", "-c", "tr '\\0' '\\n' < /proc/1/environ")).stdout;
  assert.match(env, /^CONVERTER_LISTEN=10\.68\.0\.17:4100$/m, env);
  assert.doesNotMatch(env, /DB_|PORTAL|TRACE/, env);
  const tools = await compose("exec", "-T", "converter", "sh", "-c", "for t in gcc cc make curl wget; do command -v $t; done; true");
  assert.equal(tools.stdout.trim(), "", tools.stdout);
  const kept = (await compose("exec", "-T", "converter", "sh", "-c", "find /opt/imagemagick-7.1.0-49 /opt/imagemagick-7.1.2-25 -maxdepth 2 | sort")).stdout.trim().split("\n");
  for (const v of ["7.1.0-49", "7.1.2-25"]) {
    assert.ok(kept.includes(`/opt/imagemagick-${v}/bin/magick`), `${v}: magick`);
    assert.deepEqual(kept.filter((p) => p.startsWith(`/opt/imagemagick-${v}/`) && !p.startsWith(`/opt/imagemagick-${v}/etc`)), [`/opt/imagemagick-${v}/bin`, `/opt/imagemagick-${v}/bin/magick`], `${v}: only magick and its configuration`);
  }
  const ini = await compose("exec", "-T", "converter", "stat", "-c", "%a %U", "/srv/converter/media-store.ini");
  assert.equal(ini.stdout.trim(), "444 root");
  const who = await compose("exec", "-T", "converter", "id", "-un");
  assert.equal(who.stdout.trim(), "node");
});
