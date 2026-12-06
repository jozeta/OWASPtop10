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

// ---- A08 (R8): the swap rule and the agent's own capture ----------------------------------------------------------

/** Runs python `steps` with `wifi` imported and `D` a fresh directory; returns the JSON the steps print. */
function pyWifi(steps: string, env: Record<string, string> = {}): any { // eslint-disable-line @typescript-eslint/no-explicit-any -- the driver's JSON, asserted below
  const dir = mkdtempSync(join(tmpdir(), "wifi-swap-"));
  try {
    const script = `
import importlib.util, json, os, sys, time
spec = importlib.util.spec_from_file_location("wifi", ${JSON.stringify(wifi)})
wifi = importlib.util.module_from_spec(spec); spec.loader.exec_module(wifi)
D = ${JSON.stringify(dir)}
${steps}
`;
    const r = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "", ...env } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const AGENT = "10.68.0.22";
const VICTIM = "10.68.0.14";
const CFG = `cfg = {"upstream": "portal.nordvik.example", "agent": "${AGENT}", "capture": D + "/capture.log", "agent_capture": D + "/agent.log", "swap_dir": D + "/swap"}`;
const FEED = "http://portal.nordvik.example/v/unsigned-update";

test("the swap matcher takes exactly the six feed URLs, from the agent, on a GET", { skip }, () => {
  const six = ["vulnerable", "naive", "fixed"].flatMap((m) => [`${FEED}/${m}/downloads/latest.json`, `${FEED}/${m}/downloads/nordvik-desktop-4.2.1.tar.gz`]);
  const out = pyWifi(`${CFG}
print(json.dumps([wifi.swap_target(cfg, "${AGENT}", "GET", u) for u in ${JSON.stringify(six)}]))`);
  assert.deepEqual(out, ["vulnerable", "naive", "fixed"].flatMap((m) => [[m, "latest.json"], [m, "nordvik-desktop-4.2.1.tar.gz"]]));
});

test("the swap matcher refuses other URLs, other methods and every client but the agent (Review Focus 3)", { skip }, () => {
  const refused: [string, string, string][] = [
    [VICTIM, "GET", `${FEED}/vulnerable/downloads/latest.json`],
    ["10.68.0.20", "GET", `${FEED}/vulnerable/downloads/latest.json`],
    [AGENT, "HEAD", `${FEED}/vulnerable/downloads/latest.json`],
    [AGENT, "POST", `${FEED}/vulnerable/downloads/latest.json`],
    [AGENT, "CONNECT", "portal.nordvik.example:443"],
    [AGENT, "GET", `${FEED}/vulnerable/downloads/latest.json.sig`],
    [AGENT, "GET", `${FEED}/vulnerable/downloads/latest.json?x=1`],
    [AGENT, "GET", `${FEED}/vulnerable/downloads/nordvik-desktop-4.2.tar.gz`],
    [AGENT, "GET", `${FEED}/vulnerable/downloads/other-4.2.1.tar.gz`],
    [AGENT, "GET", `${FEED}/vulnerable/downloads/../downloads/latest.json`],
    [AGENT, "GET", `${FEED}/vulnerable/downloads//latest.json`],
    [AGENT, "GET", `${FEED}/odd/downloads/latest.json`],
    [AGENT, "GET", `${FEED}/vulnerable/latest.json`],
    [AGENT, "GET", "http://portal.nordvik.example:80/v/unsigned-update/vulnerable/downloads/latest.json"],
    [AGENT, "GET", "http://PORTAL.nordvik.example/v/unsigned-update/vulnerable/downloads/latest.json"],
    [AGENT, "GET", "https://portal.nordvik.example/v/unsigned-update/vulnerable/downloads/latest.json"],
    [AGENT, "GET", "http://portal.nordvik.example/v/other/vulnerable/downloads/latest.json"],
    [AGENT, "GET", `${FEED}/vulnerable/downloads/latest.json\n`],
  ];
  const out = pyWifi(`${CFG}
print(json.dumps([wifi.swap_target(cfg, s, m, u) for s, m, u in ${JSON.stringify(refused)}]))`);
  out.forEach((r: unknown, i: number) => assert.equal(r, null, refused[i]!.join(" ")));
  const none = pyWifi(`${CFG}
cfg["agent"] = None
print(json.dumps(wifi.swap_target(cfg, "${AGENT}", "GET", "${FEED}/vulnerable/downloads/latest.json")))`);
  assert.equal(none, null, "no agent configured: nothing is ever swapped");
});

test("a swap file answers only when it is a fresh regular file of at most 1 MiB, never through a symlink", { skip }, () => {
  const out = pyWifi(`
root = D + "/swap"
os.makedirs(root + "/vulnerable"); os.makedirs(root + "/naive"); os.makedirs(D + "/elsewhere")
def put(mode, name, data):
    with open(os.path.join(root, mode, name), "wb") as f: f.write(data)
res = {}
put("vulnerable", "latest.json", b'{"version":"4.2.1"}')
res["fresh"] = (wifi.read_swap(root, "vulnerable", "latest.json") or b"").decode()
res["missing"] = wifi.read_swap(root, "vulnerable", "nordvik-desktop-4.2.1.tar.gz")
put("vulnerable", "nordvik-desktop-4.2.1.tar.gz", b"x" * (2 * 1024 * 1024))
res["two MiB"] = wifi.read_swap(root, "vulnerable", "nordvik-desktop-4.2.1.tar.gz")
put("vulnerable", "nordvik-desktop-4.2.1.tar.gz", b"x" * (1024 * 1024))
res["one MiB"] = len(wifi.read_swap(root, "vulnerable", "nordvik-desktop-4.2.1.tar.gz") or b"")
put("naive", "latest.json", b"old")
old = time.time() - 11 * 60
os.utime(os.path.join(root, "naive", "latest.json"), (old, old))
res["eleven minutes old"] = wifi.read_swap(root, "naive", "latest.json")
future = time.time() + 3600
os.utime(os.path.join(root, "naive", "latest.json"), (future, future))
res["dated in the future"] = wifi.read_swap(root, "naive", "latest.json")
with open(D + "/elsewhere/secret", "wb") as f: f.write(b"not for the agent")
os.symlink(D + "/elsewhere/secret", os.path.join(root, "naive", "nordvik-desktop-4.2.1.tar.gz"))
res["symlinked file"] = wifi.read_swap(root, "naive", "nordvik-desktop-4.2.1.tar.gz")
with open(D + "/elsewhere/latest.json", "wb") as f: f.write(b"via a linked folder")
os.symlink(D + "/elsewhere", os.path.join(root, "fixed"))
res["symlinked folder"] = wifi.read_swap(root, "fixed", "latest.json")
os.makedirs(os.path.join(root, "vulnerable", "dir.json"))
res["a folder"] = wifi.read_swap(root, "vulnerable", "dir.json")
os.mkfifo(os.path.join(root, "vulnerable", "fifo.json"))
res["a fifo"] = wifi.read_swap(root, "vulnerable", "fifo.json")
os.rename(root, D + "/real-swap"); os.symlink(D + "/real-swap", root)
res["symlinked root"] = wifi.read_swap(root, "vulnerable", "latest.json")
print(json.dumps(res))`);
  assert.equal(out["fresh"], '{"version":"4.2.1"}');
  assert.equal(out["one MiB"], 1024 * 1024);
  for (const name of ["missing", "two MiB", "eleven minutes old", "dated in the future", "symlinked file", "symlinked folder", "a folder", "a fifo", "symlinked root"]) {
    assert.equal(out[name], null, name);
  }
});

test("captures are per client: the victim's stays capture.log, the agent's is agent.log", { skip }, () => {
  const out = pyWifi(`${CFG}
print(json.dumps({"victim": wifi.capture_path(cfg, "${VICTIM}"), "agent": wifi.capture_path(cfg, "${AGENT}")}))`);
  assert.match(out.victim, /\/capture\.log$/);
  assert.match(out.agent, /\/agent\.log$/);
  const env = { WIFI_BIND: "10.68.0.20", WIFI_CLIENTS: `${VICTIM},${AGENT}`, WIFI_AGENT: AGENT, WIFI_UPSTREAM: "portal.nordvik.example", WIFI_UPSTREAM_IP: "10.68.0.12" };
  const cfg = pyWifi(`c = wifi.config()
print(json.dumps({k: c[k] for k in ("agent", "capture", "agent_capture", "swap_dir")} | {"clients": sorted(c["clients"])}))`, env);
  assert.deepEqual(cfg, { agent: AGENT, capture: "/tmp/wifi/capture.log", agent_capture: "/tmp/wifi/agent.log", swap_dir: "/tmp/wifi/swap", clients: [VICTIM, AGENT] });
  const noAgent = pyWifi(`print(json.dumps(wifi.config()["agent"]))`, { ...env, WIFI_AGENT: "" });
  assert.equal(noAgent, null, "the agent is optional (A02's tests run without one)");
});

test("WIFI_AGENT must be one of WIFI_CLIENTS and a specific address", { skip }, () => {
  const base = { PATH: process.env["PATH"] ?? "", WIFI_BIND: "10.68.0.20", WIFI_UPSTREAM: "portal.nordvik.example", WIFI_UPSTREAM_IP: "10.68.0.12" };
  for (const agent of [AGENT, "0.0.0.0", "agent"]) {
    const r = spawnSync("python3", ["-I", "-c", `import importlib.util
spec = importlib.util.spec_from_file_location("wifi", ${JSON.stringify(wifi)})
wifi = importlib.util.module_from_spec(spec); spec.loader.exec_module(wifi)
wifi.config()`], { encoding: "utf8", env: { ...base, WIFI_CLIENTS: agent === AGENT ? VICTIM : `${VICTIM},${agent}`, WIFI_AGENT: agent } });
    assert.notEqual(r.status, 0, agent);
    assert.match(r.stderr, /WIFI_AGENT|WIFI_CLIENTS/, agent);
  }
});

/** 100 KB up and back through a CONNECT tunnel on a loopback proxy whose one client is, or is not, the agent. */
function tunnel100k(asAgent: boolean): { agentLog: string; captureSize: number; echoed: number } {
  return pyWifi(`
import socket, threading
up = socket.socket(); up.bind(("127.0.0.1", 0)); up.listen(4); tls = up.getsockname()[1]
def echo():
    c, _ = up.accept()
    while True:
        d = c.recv(65536)
        if not d: break
        c.sendall(d)
    c.close()
threading.Thread(target=echo, daemon=True).start()
cfg = {"bind": "127.0.0.1", "port": 0, "upstream": "localhost", "upstream_ip": "127.0.0.1", "clients": frozenset({"127.0.0.1"}),
       "agent": ${asAgent ? '"127.0.0.1"' : "None"}, "capture": D + "/capture.log", "agent_capture": D + "/agent.log",
       "swap_dir": D + "/swap", "http_port": 1, "tls_port": tls}
srv = wifi.Wifi(cfg); threading.Thread(target=srv.serve_forever, daemon=True).start()
s = socket.create_connection(srv.server_address); s.settimeout(5)
s.sendall(b"CONNECT localhost:%d HTTP/1.1\\r\\n\\r\\n" % tls)
head = b""
while b"\\r\\n\\r\\n" not in head: head += s.recv(1)
data = bytes(range(256)) * 400
s.sendall(data)
got = 0
while got < len(data): got += len(s.recv(65536))
s.close(); time.sleep(0.5)
def read(p):
    try: return open(p, "rb").read()
    except FileNotFoundError: return b""
print(json.dumps({"agentLog": read(D + "/agent.log").decode(), "captureSize": len(read(D + "/capture.log")), "echoed": got}))`);
}

test("an agent's tunnel logs no bytes, only one closing line with the counts; the victim's capture is unchanged", { skip }, () => {
  const agent = tunnel100k(true);
  assert.equal(agent.echoed, 102400);
  assert.ok(Buffer.byteLength(agent.agentLog) < 1024, `agent.log stays under 1 KB:\n${agent.agentLog.slice(0, 300)}`);
  const lines = agent.agentLog.trimEnd().split("\n");
  assert.match(lines[0]!, /^--- \S+ 127\.0\.0\.1 → localhost:\d+ \(CONNECT, encrypted\)$/);
  assert.match(lines[1]!, /^\[[0-9a-f]{4}\] connection opened$/);
  assert.match(lines[2]!, /^\[[0-9a-f]{4}\] tunnel closed \(102400 bytes up, 102400 down\)$/);
  assert.equal(lines.length, 3);
  assert.equal(agent.captureSize, 0, "nothing in the victim's capture");
  const victim = tunnel100k(false);
  assert.ok(victim.captureSize > 102400, "the victim's tunnel is captured byte for byte, as before");
  assert.equal(victim.agentLog, "");
});
