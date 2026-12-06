import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inAttacker } from "./helpers.ts";

// The attacker box's A02 tools and the hotel Wi-Fi proxy's request handling (attacker/wifi.py, R1),
// run inside the attacker container. The proxy tests start a second instance on loopback (the same
// code and limits) in front of a throwaway upstream on 127.0.0.1 :80 and :443; the production
// instance's addresses are checked in a02-services.test.ts. Stack tests run one file at a time.

// ---- the throwaway upstream and the proxy, shared by the drivers -------------------------------

const PRELUDE = String.raw`
import json, os, signal, socket, ssl, subprocess, sys, threading, time
D = "/tmp/wifi-test-w"

def kill_stale(*ports):
    """A listener left by an earlier run (a driver that died): killed by port before a new start."""
    out = subprocess.run(["ss", "-ltnpH"], capture_output=True, text=True).stdout
    for line in out.splitlines():
        cols = line.split()
        for port in ports:
            if cols[3].endswith(":%d" % port) and "pid=" in line:
                try: os.kill(int(line.split("pid=")[1].split(",")[0].split(")")[0]), signal.SIGKILL)
                except (ProcessLookupError, ValueError): pass
    time.sleep(0.2)

class Upstream:
    """A raw upstream: records every byte each connection sends (waiting a moment for stragglers), answers 200."""
    def __init__(self, port, tls=None):
        self.received = []
        kill_stale(port)
        self.sock = socket.socket(); self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("127.0.0.1", port)); self.sock.listen(16)
        self.tls = tls
        threading.Thread(target=self.loop, daemon=True).start()
    def loop(self):
        while True:
            c, _ = self.sock.accept()
            threading.Thread(target=self.serve, args=(c,), daemon=True).start()
    def serve(self, c):
        try:
            if self.tls: c = self.tls.wrap_socket(c, server_side=True)
            c.settimeout(0.5); data = b""
            while b"\r\n\r\n" not in data:
                d = c.recv(65536)
                if not d: break
                data += d
            head, _, body = data.partition(b"\r\n\r\n")
            n = 0
            for l in head.split(b"\r\n"):
                if l.lower().startswith(b"content-length:"): n = int(l.split(b":")[1])
            try:
                while len(body) < n:
                    d = c.recv(65536)
                    if not d: break
                    body += d
                while True:  # anything after the first request
                    d = c.recv(65536)
                    if not d: break
                    body += d
            except (socket.timeout, ssl.SSLError, ConnectionError): pass
            self.received.append((head + b"\r\n\r\n" + body))
            out = b"upstream says hello"
            c.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: %d\r\nConnection: close\r\n\r\n" % len(out) + out)
        except (OSError, ssl.SSLError): pass
        finally:
            try: c.close()
            except OSError: pass

def start_proxy(port=3129, upstream_ip="127.0.0.1", capture=None):
    kill_stale(port)
    env = dict(os.environ, WIFI_BIND="127.0.0.1", WIFI_CLIENTS="127.0.0.1", WIFI_AGENT="", WIFI_UPSTREAM="localhost",
               WIFI_UPSTREAM_IP=upstream_ip, WIFI_PORT=str(port), WIFI_CAPTURE=capture or D + "/capture.log")
    p = subprocess.Popen(["python3", "-I", "/opt/wifi.py"], env=env, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: socket.create_connection(("127.0.0.1", port), timeout=0.2).close(); return p
        except OSError: time.sleep(0.1)
    p.kill(); raise SystemExit("proxy did not start")

def ask(raw, port=3129, wait=3.0):
    s = socket.create_connection(("127.0.0.1", port)); s.settimeout(wait); s.sendall(raw)
    out = b""
    try:
        while True:
            d = s.recv(65536)
            if not d: break
            out += d
    except (socket.timeout, ConnectionError): pass
    s.close(); return out

def capture(path=None):
    try: return open(path or D + "/capture.log", "rb").read()
    except FileNotFoundError: return b""
`;

const run = async (body: string, timeoutMs = 90_000) => {
  const r = await inAttacker([String.raw`rm -rf /tmp/wifi-test-w; mkdir -p /tmp/wifi-test-w; python3 -I - <<'PY'`, PRELUDE, body, "PY"], timeoutMs);
  assert.equal(r.code, 0, `${r.stdout}\n${r.stderr}`);
  const line = r.stdout.split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(line, `no RESULT in: ${r.stdout}\n${r.stderr}`);
  return JSON.parse(line.slice(7)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the driver's JSON, asserted below
};

// ---- the tools in the image ----------------------------------------------------------------------

test("John lists every format the lessons crack, and z3 imports (the image installs both unpinned)", async () => {
  const r = await inAttacker(["john --list=formats | tr ',' '\\n' | tr -d ' ' | tr 'A-Z' 'a-z' | grep -xE 'raw-md5|dynamic_4|dynamic_24|dynamic_25|pbkdf2-hmac-sha1|argon2|hmac-sha256' | sort -u | tr '\\n' ' '; echo", "john --list=subformats | grep -E '^Format = dynamic_(4|24|25) ' | wc -l", "python3 -c 'import z3; print(z3.get_version_string())'"]);
  assert.equal(r.code, 0, r.stderr);
  const [formats, dynamic, z3] = r.stdout.trim().split("\n");
  // The dynamic formats are listed as "dynamic_n" in the formats line and by name in the sub-format list.
  const got = new Set(formats!.trim().split(" "));
  for (const f of ["raw-md5", "pbkdf2-hmac-sha1", "argon2", "hmac-sha256"]) assert.ok(got.has(f), `${f} in ${formats}`);
  assert.equal(dynamic, "3", "dynamic_4, dynamic_24 and dynamic_25");
  assert.match(z3!, /^\d+\.\d+/, "z3 imports");
});

test("v8-random.py in the attacker predicts the next five Node 24 Math.random() tokens from the fixtures", async () => {
  const fixture = JSON.parse(readFileSync(new URL("../fixtures/a02/v8-random.json", import.meta.url), "utf8")) as Record<string, { tokens: string[]; next: string[] }>;
  for (const name of ["short", "long"]) {
    const f = fixture[name]!;
    assert.match(f.tokens.join(" "), /^[0-9a-f ]+$/);
    const r = await inAttacker([`python3 -I /opt/tools/v8-random.py ${f.tokens.join(" ")}`]);
    assert.equal(r.code, 0, `${name}: ${r.stdout}${r.stderr}`);
    assert.deepEqual(r.stdout.trim().split("\n"), f.next, name);
  }
  const bad = await inAttacker(["python3 -I /opt/tools/v8-random.py 1234567890abc 0fedcba987654 2468ace13579b 13579bdf2468a 0000000000001; echo EXIT $?"]);
  assert.match(bad.stdout, /^no state found\nEXIT 1$/m);
});

test("ecb-blocks.py runs in the attacker, and mt-clone.py is not installed", async () => {
  const mt = await inAttacker(["test -e /opt/tools/mt-clone.py; echo $?"]);
  assert.equal(mt.stdout.trim(), "1");
  const ecb = await inAttacker(["v=$(python3 -c \"import base64;print(base64.urlsafe_b64encode(bytes(range(48))).decode().rstrip('='))\")", 'python3 -I /opt/tools/ecb-blocks.py split "$v" | wc -l', 'python3 -I /opt/tools/ecb-blocks.py join "$v:2-2" "$v:0-1" | python3 -c "import base64,sys;b=base64.urlsafe_b64decode(sys.stdin.read().strip()+\'==\');print(b[:16]==bytes(range(32,48)), len(b))"']);
  assert.deepEqual(ecb.stdout.trim().split("\n"), ["4", "True 48"], ecb.stderr);
});

// ---- the proxy's request handling ---------------------------------------------------------------

test("a request with no headers left after the hop-by-hop drop reaches the upstream as exactly one request", async () => {
  const out = await run(String.raw`
up = Upstream(80)
proxy = start_proxy()
try:
    res = {}
    ask(b"GET http://localhost/x HTTP/1.1\r\n\r\n")
    ask(b"GET http://localhost/y HTTP/1.1\r\nProxy-Connection: keep-alive\r\nConnection: keep-alive\r\n\r\n")
    time.sleep(0.5)
    res["received"] = [r.decode("latin1") for r in up.received]
    print("RESULT " + json.dumps(res))
finally:
    proxy.kill()
`);
  assert.deepEqual(out["received"], [
    "GET /x HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
    "GET /y HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
  ], "each header-less request arrives as one request, nothing after the blank line");
});

test("the proxy rewrites Host, drops Upgrade and pipelined requests, and refuses each named bad request with a 403", async () => {
  const out = await run(String.raw`
up80 = Upstream(80)
proxy = start_proxy()
try:
    res = {}
    ask(b"GET http://localhost/host HTTP/1.1\r\nHost: evil.example\r\nCookie: a=b\r\n\r\n")
    ask(b"GET http://localhost/up HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
    ask(b"GET http://localhost/one HTTP/1.1\r\nHost: localhost\r\n\r\nGET http://localhost/two HTTP/1.1\r\nHost: localhost\r\n\r\n")
    time.sleep(0.5)
    res["received"] = [r.decode("latin1") for r in up80.received]
    before = len(up80.received)
    cases = {
      "other host": b"GET http://127.0.0.1/ HTTP/1.1\r\nHost: x\r\n\r\n",
      "other port": b"GET http://localhost:3000/ HTTP/1.1\r\nHost: x\r\n\r\n",
      "shop": b"GET http://shop:3000/ HTTP/1.1\r\nHost: shop:3000\r\n\r\n",
      "connect other port": b"CONNECT localhost:3000 HTTP/1.1\r\n\r\n",
      "connect plain port": b"CONNECT localhost:80 HTTP/1.1\r\n\r\n",
      "connect other host": b"CONNECT 10.66.0.20:7000 HTTP/1.1\r\n\r\n",
      "put": b"PUT http://localhost/ HTTP/1.1\r\nHost: localhost\r\n\r\n",
      "userinfo": b"GET http://localhost@127.0.0.1/ HTTP/1.1\r\nHost: x\r\n\r\n",
      "chunked": b"POST http://localhost/ HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
      "huge length": b"POST http://localhost/ HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2000000\r\n\r\n",
      "duplicate length": b"POST http://localhost/ HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1\r\nContent-Length: 1\r\n\r\nx",
      "body on get": b"GET http://localhost/ HTTP/1.1\r\nHost: localhost\r\nContent-Length: 3\r\n\r\nabc",
      "origin form": b"GET /x HTTP/1.1\r\nHost: localhost\r\n\r\n",
      "big head": b"GET http://localhost/ HTTP/1.1\r\nHost: localhost\r\nX-Big: " + b"a" * 70000 + b"\r\n\r\n",
      "bare LF": b"GET http://localhost/ HTTP/1.1\nHost: localhost\n\n",
      "bare LF in a header": b"GET http://localhost/ HTTP/1.1\r\nHost: localhost\nX-A: b\r\n\r\n",
      "garbage": b"nonsense\r\n\r\n",
      "no header colon": b"GET http://localhost/ HTTP/1.1\r\nHost localhost\r\n\r\n",
      "http/2": b"GET http://localhost/ HTTP/2.0\r\n\r\n",
    }
    res["refused"] = {name: ask(raw).split(b"\r\n")[0].decode(errors="replace") for name, raw in cases.items()}
    res["reached"] = len(up80.received) != before
    print("RESULT " + json.dumps(res))
finally:
    proxy.kill()
`);
  const [host, upgrade, pipelined] = out["received"] as string[];
  assert.match(host!, /^GET \/host HTTP\/1\.1\r\nHost: localhost\r\nCookie: a=b\r\nConnection: close\r\n\r\n$/, "Host is the upstream's, not the client's");
  assert.doesNotMatch(host!, /evil/);
  assert.equal(upgrade, "GET /up HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n", "Upgrade and Connection: Upgrade are dropped");
  assert.equal(pipelined, "GET /one HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n", "the second, pipelined request is not relayed");
  assert.equal(out["received"].length, 3);
  for (const [name, line] of Object.entries(out["refused"] as Record<string, string>)) {
    assert.equal(line, "HTTP/1.1 403 Forbidden", name);
  }
  assert.equal(out["reached"], false, "nothing reached the upstream");
});

test("the capture tags every line with its connection, so overlapping connections stay readable", async () => {
  const out = await run(String.raw`
up = Upstream(80)
proxy = start_proxy()
try:
    results = []
    def one(i):
        results.append(ask(b"GET http://localhost/asset-%d HTTP/1.1\r\nHost: localhost\r\nCookie: n=%d\r\n\r\n" % (i, i)))
    threads = [threading.Thread(target=one, args=(i,)) for i in range(6)]
    for t in threads: t.start()
    for t in threads: t.join()
    time.sleep(0.5)
    print("RESULT " + json.dumps({"capture": capture().decode("utf-8")}))
finally:
    proxy.kill()
`);
  const lines = (out["capture"] as string).split("\n").filter(Boolean);
  const headers = lines.filter((l) => l.startsWith("---"));
  assert.equal(headers.length, 6);
  for (const h of headers) assert.match(h, /^--- \d{4}-\d\d-\d\dT[\d:]+Z 127\.0\.0\.1 → localhost:80 \(HTTP\)$/);
  const ids = lines.filter((l) => /^\[[0-9a-f]{4}\] connection opened$/.test(l)).map((l) => l.slice(1, 5));
  assert.equal(new Set(ids).size, 6, "six different ids");
  for (const l of lines.filter((l) => !l.startsWith("---") && !l.endsWith("connection opened"))) assert.match(l, /^\[[0-9a-f]{4}\] [<>] /, l);
  // Each connection's request is readable under its own id.
  for (const id of ids) {
    const mine = lines.filter((l) => l.startsWith(`[${id}] > `));
    assert.match(mine[0]!, /^\[[0-9a-f]{4}\] > GET http:\/\/localhost\/asset-\d HTTP\/1\.1\r?$/);
    assert.ok(mine.some((l) => /Cookie: n=\d/.test(l)));
  }
});

test("a quiet capture starts afresh on the victim's next connection, and the test proxy never outlives the test", async () => {
  const out = await run(String.raw`
up = Upstream(80)
cap = D + "/quiet.log"
proxy = start_proxy(3131, capture=cap)
try:
    ask(b"GET http://localhost/first-run HTTP/1.1\r\nHost: localhost\r\n\r\n", port=3131); time.sleep(1)
    ask(b"GET http://localhost/same-run HTTP/1.1\r\nHost: localhost\r\n\r\n", port=3131)
    mid = capture(cap).decode()
    time.sleep(31)
    ask(b"GET http://localhost/next-run HTTP/1.1\r\nHost: localhost\r\n\r\n", port=3131)
    end = capture(cap).decode()
    print("RESULT " + json.dumps({"same": "/first-run" in mid and "/same-run" in mid, "keptFirst": "/first-run" in end, "hasNext": "/next-run" in end}))
finally:
    proxy.kill()
    proxy.wait()
`, 120_000);
  assert.deepEqual(out, { same: true, keptFirst: false, hasNext: true });
  const left = await inAttacker(["ss -ltnH | grep -c ':313[01] ' || true"]);
  assert.equal(left.stdout.trim(), "0", "no test listener is left behind");
});

// ---- A08 (R8): the swap rule, on a loopback instance with a victim (127.0.0.1) and an agent (127.0.0.2) -------------
// The production instance's agent (10.68.0.22) is tested with the agent itself (a08-unsigned-update, F5).

const SWAP_PRELUDE = String.raw`
FEED = "/v/unsigned-update/%s/downloads/%s"
def start_swap_proxy(port=3132):
    kill_stale(port)
    env = dict(os.environ, WIFI_BIND="127.0.0.1", WIFI_CLIENTS="127.0.0.1,127.0.0.2", WIFI_AGENT="127.0.0.2",
               WIFI_UPSTREAM="localhost", WIFI_UPSTREAM_IP="127.0.0.1", WIFI_PORT=str(port),
               WIFI_CAPTURE=D + "/capture.log", WIFI_AGENT_CAPTURE=D + "/agent.log", WIFI_SWAP=D + "/swap")
    p = subprocess.Popen(["python3", "-I", "/opt/wifi.py"], env=env, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: socket.create_connection(("127.0.0.1", port), timeout=0.2).close(); return p
        except OSError: time.sleep(0.1)
    p.kill(); raise SystemExit("proxy did not start")

def ask_from(src, raw, port=3132, wait=3.0):
    s = socket.create_connection(("127.0.0.1", port), source_address=(src, 0)); s.settimeout(wait); s.sendall(raw)
    out = b""
    try:
        while True:
            d = s.recv(65536)
            if not d: break
            out += d
    except (socket.timeout, ConnectionError): pass
    s.close(); return out

def put(mode, name, data, age=0):
    os.makedirs(D + "/swap/" + mode, exist_ok=True)
    path = D + "/swap/%s/%s" % (mode, name)
    with open(path, "wb") as f: f.write(data)
    if age: os.utime(path, (time.time() - age, time.time() - age))

def get(path):
    return b"GET http://localhost%s HTTP/1.1\r\nHost: localhost\r\nUser-Agent: nordvik-desktop\r\n\r\n" % path.encode()
`;

test("the swap answers the agent's feed GET from the swap file, never the victim's, a stale file, other URLs or a CONNECT", async () => {
  const out = await run(SWAP_PRELUDE + String.raw`
up80 = Upstream(80)
up443 = Upstream(443)
proxy = start_swap_proxy()
try:
    res = {}
    put("vulnerable", "nordvik-desktop-4.2.1.tar.gz", b"ATTACKER-PACKAGE")
    put("naive", "latest.json", b'{"version":"4.2.1"}')
    put("fixed", "latest.json", b"stale", age=11 * 60)
    res["agent package"] = ask_from("127.0.0.2", get(FEED % ("vulnerable", "nordvik-desktop-4.2.1.tar.gz"))).decode("latin1")
    res["agent manifest"] = ask_from("127.0.0.2", get(FEED % ("naive", "latest.json"))).decode("latin1")
    res["reached after swaps"] = len(up80.received)
    res["victim same path"] = ask_from("127.0.0.1", get(FEED % ("vulnerable", "nordvik-desktop-4.2.1.tar.gz"))).decode("latin1")
    res["agent stale"] = ask_from("127.0.0.2", get(FEED % ("fixed", "latest.json"))).decode("latin1")
    res["agent other url"] = ask_from("127.0.0.2", get(FEED % ("vulnerable", "nordvik-desktop-4.2.1.tar.gz") + "?x")).decode("latin1")
    res["agent head"] = ask_from("127.0.0.2", get(FEED % ("naive", "latest.json")).replace(b"GET ", b"HEAD ", 1)).decode("latin1")
    res["agent connect"] = ask_from("127.0.0.2", b"CONNECT localhost:443 HTTP/1.1\r\n\r\n" + get(FEED % ("naive", "latest.json"))).decode("latin1")
    time.sleep(0.5)
    res["upstream paths"] = sorted(r.split(b"\r\n")[0].decode("latin1") for r in up80.received)
    res["tunnelled"] = [r.split(b"\r\n")[0].decode("latin1") for r in up443.received]
    res["capture"] = capture(D + "/capture.log").decode()
    res["agent log"] = capture(D + "/agent.log").decode()
    print("RESULT " + json.dumps(res))
finally:
    proxy.kill()
`);
  assert.match(out["agent package"], /^HTTP\/1\.1 200 OK\r\nContent-Type: application\/gzip\r\nContent-Length: 16\r\n[\s\S]*\r\n\r\nATTACKER-PACKAGE$/);
  assert.match(out["agent manifest"], /^HTTP\/1\.1 200 OK\r\nContent-Type: application\/json; charset=utf-8\r\n[\s\S]*\r\n\r\n\{"version":"4\.2\.1"\}$/);
  assert.equal(out["reached after swaps"], 0, "a swapped request never reaches the portal");
  for (const name of ["victim same path", "agent stale", "agent other url"]) assert.match(out[name], /upstream says hello$/, name);
  assert.match(out["agent head"], /^HTTP\/1\.1 200 OK/, "a HEAD is relayed");
  assert.doesNotMatch(out["agent head"], /version/);
  assert.match(out["agent connect"], /^HTTP\/1\.1 200 Connection Established\r\n\r\nHTTP\/1\.1 200 OK[\s\S]*upstream says hello$/, "a CONNECT is an opaque tunnel");
  assert.deepEqual(out["tunnelled"], ["GET http://localhost/v/unsigned-update/naive/downloads/latest.json HTTP/1.1"], "the tunnel carried the request untouched");
  assert.deepEqual(out["upstream paths"], [
    "GET /v/unsigned-update/fixed/downloads/latest.json HTTP/1.1",
    "GET /v/unsigned-update/vulnerable/downloads/nordvik-desktop-4.2.1.tar.gz HTTP/1.1",
    "GET /v/unsigned-update/vulnerable/downloads/nordvik-desktop-4.2.1.tar.gz?x HTTP/1.1",
    "HEAD /v/unsigned-update/naive/downloads/latest.json HTTP/1.1",
  ]);
  const agentLog = out["agent log"] as string;
  const swapped = agentLog.split("\n").filter((l) => l.startsWith("swapped "));
  assert.deepEqual(swapped, [
    "swapped http://localhost/v/unsigned-update/vulnerable/downloads/nordvik-desktop-4.2.1.tar.gz (16 bytes)",
    "swapped http://localhost/v/unsigned-update/naive/downloads/latest.json (19 bytes)",
  ]);
  assert.match(agentLog, /^--- \S+ 127\.0\.0\.2 → localhost:443 \(CONNECT, encrypted\)$/m, "the agent's tunnel is in its own capture");
  const capture = out["capture"] as string;
  assert.doesNotMatch(capture, /127\.0\.0\.2|\/naive\/|\/fixed\/|\?x|CONNECT/, "the victim's capture holds none of the agent's traffic");
  assert.equal(capture.split("\n").filter((l) => l.startsWith("--- ")).length, 1, "the victim's one connection");
  assert.match(capture, /^--- \S+ 127\.0\.0\.1 → localhost:80 \(HTTP\)$/m);
  assert.doesNotMatch(capture, /swapped/);
});

test("the agent holds at most 3 of the 8 connections; the victim still gets through", async () => {
  const out = await run(SWAP_PRELUDE + String.raw`
up80 = Upstream(80)
proxy = start_swap_proxy(3133)
try:
    held = []
    for _ in range(3):
        s = socket.create_connection(("127.0.0.1", 3133), source_address=("127.0.0.2", 0)); s.sendall(b"GET http://local"); held.append(s)
    time.sleep(0.3)
    fourth = ask_from("127.0.0.2", get("/x"), port=3133, wait=2.0)
    victim = ask_from("127.0.0.1", get("/y"), port=3133)
    for s in held: s.close()
    time.sleep(0.5)
    again = ask_from("127.0.0.2", get("/z"), port=3133)
    print("RESULT " + json.dumps({"fourth": fourth.decode("latin1"), "victim": victim.decode("latin1"), "again": again.decode("latin1")}))
finally:
    proxy.kill()
`);
  assert.equal(out["fourth"], "", "the agent's fourth connection is closed without a byte");
  assert.match(out["victim"], /upstream says hello$/);
  assert.match(out["again"], /upstream says hello$/, "a slot comes back when a connection ends");
});
