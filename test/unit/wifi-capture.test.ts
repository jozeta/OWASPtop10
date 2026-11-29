import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The capture log of attacker/wifi.py (R1): text only, one id and direction on every relayed line, so
// nothing a victim's request or a response carries can forge a connection line or rewrite one.
// wifi.py is imported (it does nothing until main()) in a python3 -I child.

const wifi = new URL("../../attacker/wifi.py", import.meta.url).pathname;
const hasPython = spawnSync("python3", ["-I", "-c", "pass"]).status === 0;

/** Runs `steps` (python statements using `cap`, `stream(owner, prefix)` and `HEADER`) and returns the capture file. */
function capture(steps: string): string {
  const dir = mkdtempSync(join(tmpdir(), "wifi-capture-"));
  try {
    const script = `
import importlib.util, sys
spec = importlib.util.spec_from_file_location("wifi", ${JSON.stringify(wifi)})
wifi = importlib.util.module_from_spec(spec); spec.loader.exec_module(wifi)
cap = wifi.Capture(${JSON.stringify(join(dir, "c", "capture.log"))})
def stream(cid, direction):
    return wifi.Stream(cap, (cid, direction), "[%s] %s " % (cid, ">" if direction == "c" else "<"))
def header(cid):
    cap.write(None, "", "--- 2026-11-29T00:00:00Z 10.68.0.14 \\u2192 portal.nordvik.example:80 (HTTP)\\n")
    cap.write(None, "", "[%s] connection opened\\n" % cid)
${steps}
`;
    const r = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(join(dir, "c", "capture.log"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const skip = !hasPython && "python3 missing";
const connectionLines = (text: string) => text.split("\n").filter((l) => l.startsWith("---"));

test("a forged connection line split across chunks stays one prefixed line of the body", { skip }, () => {
  const text = capture(`
header("aaaa")
c = stream("aaaa", "c")
c.feed(b"a\\n-")
c.feed(b"-- 2026-11-29T00:00:00Z 10.68.0.14 \\xe2\\x86\\x92 forged.example:80 (HTTP)\\n")
c.feed(b"x\\n--")
c.feed(b"- another\\n")
c.feed(b"", final=True)
`);
  assert.equal(connectionLines(text).length, 1, `only the real connection line starts with ---:\n${text}`);
  for (const line of text.split("\n").filter(Boolean).slice(2)) assert.match(line, /^\[aaaa\] > /, line);
  assert.match(text, /\[aaaa\] > --- 2026-11-29T00:00:00Z 10\.68\.0\.14 → forged\.example:80/);
});

test("a bare carriage return is shown as a dot, also across chunks; CRLF is kept", { skip }, () => {
  const text = capture(`
header("bbbb")
c = stream("bbbb", "c")
c.feed(b"GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n")
c.feed(b"line\\rOVERWRITE\\n")
c.feed(b"end\\r")
c.feed(b"\\nnext\\r")
c.feed(b"", final=True)
`);
  assert.ok(!/\r(?!\n)/.test(text), "no bare CR reaches the capture");
  assert.match(text, /\[bbbb\] > line·OVERWRITE\n/);
  assert.match(text, /\[bbbb\] > end\r\n/, "a CR + LF pair split over two chunks stays a pair");
  assert.match(text, /\[bbbb\] > next·$/, "a CR held at the end of the connection is shown as a dot");
  assert.match(text, /\[bbbb\] > GET \/ HTTP\/1\.1\r\n/);
});

test("bidirectional marks, line separators, escapes and invalid bytes are shown as dots", { skip }, () => {
  const text = capture(`
header("cccc")
u = stream("cccc", "u")
u.feed("a\\u200eb\\u200fc\\u061cd\\u202ee\\u2066f\\u2028g\\x1b[31mh\\x00i\\x7fj".encode() + b"\\xff\\xfe")
u.feed(b"", final=True)
`);
  const line = text.split("\n").find((l) => l.startsWith("[cccc] < "))!;
  assert.equal(line, "[cccc] < a.b.c.d.e.f.g.[31mh.i.j..");
});

test("two connections' lines never run together: each line starts with its own id and direction", { skip }, () => {
  const text = capture(`
header("d001")
a = stream("d001", "c"); b = stream("d002", "c"); r = stream("d001", "u")
a.feed(b"GET /one HTTP/1.1")
b.feed(b"GET /two HTTP/1.1\\r\\n")
r.feed(b"HTTP/1.1 200 OK\\r\\n")
a.feed(b"\\r\\n")
`);
  for (const line of text.split("\n").filter(Boolean).slice(2)) assert.match(line, /^\[d00[12]\] [<>] /, line);
  assert.match(text, /\[d001\] > GET \/one HTTP\/1\.1\n/);
});
