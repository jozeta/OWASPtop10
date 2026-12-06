import { test } from "node:test";
import assert from "node:assert/strict";
import { attackerTool, clearCollector, clubShell, collectorLog, compose, inAttacker, resetA02Shop, shopSql } from "./helpers.ts";

// A02's infrastructure on the attacker box: the hotel Wi-Fi proxy (attacker/wifi.py, R1). The
// production instance listens on 10.68.0.20:3128 and takes the victim bot (10.68.0.14) only; the
// portal.nordvik.example alias comes with Task 2, so everything that needs a relayed answer runs
// against a second instance started inside the attacker container, with a throwaway upstream on its
// own loopback (the same code, the same limits; only the addresses differ).


/** `node -e` code for the victim, shop or portal container: send raw bytes to the proxy, print what comes back as JSON. */
const rawClient = (payloads: string[], waitMs = 2500) => `
const net = require("node:net");
const payloads = ${JSON.stringify(payloads)};
const ask = (p) => new Promise((resolve) => {
  const s = net.connect(3128, "10.68.0.20");
  const chunks = [];
  let closed = false, connected = false;
  s.setTimeout(${waitMs}, () => s.destroy());
  s.on("connect", () => { connected = true; s.write(Buffer.from(p, "latin1")); });
  s.on("data", (d) => chunks.push(d));
  s.on("error", () => {});
  s.on("close", () => { closed = true; resolve({ connected, closed, text: Buffer.concat(chunks).toString("latin1") }); });
});
(async () => { const out = []; for (const p of payloads) out.push(await ask(p)); console.log(JSON.stringify(out)); })();
`;
const askFrom = async (service: string, payloads: string[], waitMs?: number) => {
  const r = await compose("exec", "-T", service, "node", "-e", rawClient(payloads, waitMs));
  assert.equal(r.code, 0, `${service}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout.trim()) as { connected: boolean; closed: boolean; text: string }[];
};
const request = (line: string, headers: string[] = [], body = "") =>
  `${line}\r\n${[...headers, ...(body ? [`Content-Length: ${body.length}`] : [])].join("\r\n")}${headers.length || body ? "\r\n" : ""}\r\n${body}`;

test("the attacker listens on exactly 10.67.0.20:7681, 10.67.0.20:7001, 10.68.0.20:8000, 198.51.100.20:8000 and 10.68.0.20:3128", async () => {
  const ss = await compose("exec", "-T", "attacker", "ss", "-ltnH");
  const local = ss.stdout.split("\n").filter(Boolean).map((l) => l.trim().split(/\s+/)[3] ?? "");
  assert.ok(!local.some((a) => /^(0\.0\.0\.0|\*|\[::\]):/.test(a)), `a wildcard listener exists: ${local.join(", ")}`);
  assert.deepEqual(
    local.filter((a) => !a.startsWith("127.0.0.11:")).sort(),
    ["10.67.0.20:7001", "10.67.0.20:7681", "10.68.0.20:3128", "10.68.0.20:8000", "198.51.100.20:8000"],
    local.join(", "),
  );
});

test("the Wi-Fi proxy refuses every source but the victim", async () => {
  const probe = request("GET http://portal.nordvik.example/ HTTP/1.1", ["Host: portal.nordvik.example"]);
  for (const service of ["shop", "portal"]) {
    const [r] = await askFrom(service, [probe]);
    // Closed without a byte (or, at most, a 403): never a relayed answer.
    assert.ok(r!.text === "" || /^HTTP\/1\.1 403 /.test(r!.text), `${service} got: ${r!.text.slice(0, 80)}`);
    assert.ok(!/^HTTP\/1\.[01] (200|30\d|404|502)/.test(r!.text), `${service} was relayed`);
  }
});

test("from the victim it relays only portal.nordvik.example:80 and CONNECT :443", async () => {
  const marker = `wifi-probe-${process.pid}-${Date.now()}`;
  const answers = await askFrom("victim", [
    request(`GET http://10.68.0.10:8079/ HTTP/1.1`, ["Host: 10.68.0.10:8079"]),
    request(`GET http://10.68.0.20:8000/c?${marker} HTTP/1.1`, ["Host: 10.68.0.20:8000"]),
    request(`CONNECT 10.66.0.20:7000 HTTP/1.1`, ["Host: 10.66.0.20:7000"]),
    request(`CONNECT portal.nordvik.example:3000 HTTP/1.1`, ["Host: portal.nordvik.example:3000"]),
    request(`GET http://shop:3000/ HTTP/1.1`, ["Host: shop:3000"]),
    request(`GET http://portal.nordvik.example:3000/ HTTP/1.1`, ["Host: portal.nordvik.example:3000"]),
    request(`GET http://portal.nordvik.example@10.68.0.20:8000/c?${marker} HTTP/1.1`, ["Host: x"]),
    request(`PUT http://portal.nordvik.example/ HTTP/1.1`, ["Host: portal.nordvik.example"]),
    request(`GET /c?${marker} HTTP/1.1`, ["Host: 10.68.0.20:8000"]),
  ]);
  answers.forEach((a, i) => {
    assert.ok(a.connected && a.closed, `request ${i} ends with a closed connection`);
    assert.match(a.text, /^HTTP\/1\.1 403 Forbidden\r\n/, `request ${i}: ${a.text.slice(0, 60)}`);
  });
  // Nothing reached the collector (it logs every /c request), and nothing was captured.
  const seen = await inAttacker([`curl -s -m 3 http://10.68.0.20:8000/log.txt | grep -c ${marker} || true`, `grep -c ${marker} /tmp/wifi/capture.log 2>/dev/null || true`]);
  assert.deepEqual(seen.stdout.trim().split("\n"), ["0", "0"], `the marker reached something: ${seen.stdout}`);
});

// A second proxy in the attacker container, on loopback, in front of a throwaway upstream on 127.0.0.1 :80
// and :443 (TLS with a throwaway certificate). The driver prints one JSON object of what it saw.
const DRIVER = String.raw`
set -eu
D=/tmp/wifi-test; rm -rf $D; mkdir -p $D; cd $D
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout k.pem -out c.pem -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost 2>/dev/null
python3 -I - <<'PY'
import http.server, json, os, socket, ssl, subprocess, sys, threading, time
D = "/tmp/wifi-test"
seen = {"http": [], "https": []}
class H(http.server.BaseHTTPRequestHandler):
    scheme = "http"
    def handle_any(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n).decode("latin1")
        seen[self.scheme].append({"line": self.requestline, "headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})
        out = b"upstream says hello"
        self.send_response(200); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
    do_GET = do_POST = do_HEAD = handle_any
    def log_message(self, *a): pass
class Plain(H): scheme = "http"
class Tls(H): scheme = "https"
plain = http.server.ThreadingHTTPServer(("127.0.0.1", 80), Plain)
tls = http.server.ThreadingHTTPServer(("127.0.0.1", 443), Tls)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(D + "/c.pem", D + "/k.pem")
tls.socket = ctx.wrap_socket(tls.socket, server_side=True)
for s in (plain, tls): threading.Thread(target=s.serve_forever, daemon=True).start()

def start(upstream_ip="127.0.0.1", capture=D + "/capture.log"):
    env = dict(os.environ, WIFI_BIND="127.0.0.1", WIFI_CLIENTS="127.0.0.1", WIFI_AGENT="", WIFI_UPSTREAM="localhost",
               WIFI_UPSTREAM_IP=upstream_ip, WIFI_PORT="3129", WIFI_CAPTURE=capture)
    p = subprocess.Popen(["python3", "-I", "/opt/wifi.py"], env=env, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try: socket.create_connection(("127.0.0.1", 3129), timeout=0.2).close(); return p
        except OSError: time.sleep(0.1)
    raise SystemExit("proxy did not start")

def ask(raw, wait=3.0):
    s = socket.create_connection(("127.0.0.1", 3129)); s.settimeout(wait); s.sendall(raw)
    out = b""
    try:
        while True:
            d = s.recv(65536)
            if not d: break
            out += d
    except (socket.timeout, ConnectionError): pass
    s.close(); return out

def capture():
    try: return open(D + "/capture.log", "rb").read()
    except FileNotFoundError: return b""

result = {}
proxy = start()
try:
    # 1. a plain POST is relayed, and its bytes (the marker) are in the capture
    plain_marker = b"plain-marker-" + str(os.getpid()).encode()
    body = b"customer=erik.lund&secret=" + plain_marker
    res = ask(b"POST http://localhost/app/login HTTP/1.1\r\nHost: localhost\r\nProxy-Connection: keep-alive\r\nCookie: a=b\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: %d\r\n\r\n" % len(body) + body)
    cap = capture()
    result["plain"] = {"answer": res.split(b"\r\n")[0].decode(), "body": res.split(b"\r\n\r\n", 1)[-1].decode(),
                       "inCapture": plain_marker in cap, "header": [l for l in cap.decode("utf-8", "replace").split("\n") if l.startswith("---")],
                       "upstream": seen["http"][-1] if seen["http"] else None}
    # 2. a CONNECT tunnel: 200, then real TLS; the capture holds ciphertext only
    tls_marker = "tls-marker-" + str(os.getpid())
    s = socket.create_connection(("127.0.0.1", 3129)); s.settimeout(5)
    s.sendall(b"CONNECT localhost:443 HTTP/1.1\r\nHost: localhost:443\r\n\r\n")
    head = b""
    while b"\r\n\r\n" not in head: head += s.recv(1)
    cctx = ssl.create_default_context(cafile=D + "/c.pem")
    t = cctx.wrap_socket(s, server_hostname="localhost")
    t.sendall(("POST /app/login HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Length: %d\r\n\r\n%s" % (len(tls_marker) + 7, "secret=" + tls_marker)).encode())
    answer = b""
    try:
        while True:
            d = t.recv(4096)
            if not d: break
            answer += d
    except (ssl.SSLError, ConnectionError, socket.timeout): pass
    t.close(); time.sleep(0.3)
    cap = capture()
    result["tunnel"] = {"connectAnswer": head.split(b"\r\n")[0].decode(), "tlsAnswerOk": answer.startswith(b"HTTP/1.0 200") or answer.startswith(b"HTTP/1.1 200"),
                        "markerInCapture": tls_marker.encode() in cap, "upstreamSawMarker": any(tls_marker in r["body"] for r in seen["https"]),
                        "header": [l for l in cap.decode("utf-8", "replace").split("\n") if l.startswith("---") and "CONNECT" in l]}
    # 3. refusals: 403, nothing reaches either upstream
    before = (len(seen["http"]), len(seen["https"]))
    bad = [b"GET http://127.0.0.1/ HTTP/1.1\r\nHost: x\r\n\r\n", b"GET http://localhost:3000/ HTTP/1.1\r\nHost: x\r\n\r\n",
           b"GET http://shop:3000/ HTTP/1.1\r\nHost: shop:3000\r\n\r\n", b"CONNECT localhost:3000 HTTP/1.1\r\n\r\n",
           b"CONNECT 10.66.0.20:7000 HTTP/1.1\r\n\r\n", b"CONNECT localhost:80 HTTP/1.1\r\n\r\n",
           b"PUT http://localhost/ HTTP/1.1\r\nHost: localhost\r\n\r\n", b"GET http://localhost@127.0.0.1/ HTTP/1.1\r\nHost: x\r\n\r\n",
           b"POST http://localhost/ HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
           b"POST http://localhost/ HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2000000\r\n\r\n", b"GET /x HTTP/1.1\r\nHost: localhost\r\n\r\n",
           b"GET http://localhost/ HTTP/1.1\r\nHost: localhost\r\nX-Big: " + b"a" * 70000 + b"\r\n\r\n", b"nonsense\r\n\r\n"]
    result["refused"] = [ask(b).split(b"\r\n")[0].decode(errors="replace") for b in bad]
    result["refusedReachedUpstream"] = (len(seen["http"]), len(seen["https"])) != before
    # 4. the name must resolve to exactly the configured address
    proxy.terminate(); proxy.wait()
    proxy = start(upstream_ip="127.0.0.2")
    before = len(seen["http"])
    result["mismatch"] = {"answer": ask(b"GET http://localhost/ HTTP/1.1\r\nHost: localhost\r\n\r\n").split(b"\r\n")[0].decode(), "reached": len(seen["http"]) != before}
    # 5. the capture is capped: five 1 MiB bodies leave it between 1 MiB and 4 MiB
    proxy.terminate(); proxy.wait()
    proxy = start()
    for _ in range(5):
        ask(b"POST http://localhost/big HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1000000\r\n\r\n" + b"x" * 1000000, wait=10)
    size = len(capture())
    result["capSize"] = size
    # 6. text only: control bytes are shown as dots, and a body line starting with --- cannot forge a connection line
    ask(b"POST http://localhost/x HTTP/1.1\r\nHost: localhost\r\nContent-Length: 40\r\n\r\n\x1b[31mred\x1b[0m\n--- forged line\n\x00\x07 end padding....")
    cap = capture().decode("utf-8", "replace")
    result["clean"] = {"noEscape": "\x1b" not in cap and "\x00" not in cap and "\x07" not in cap, "noForged": not any(l.startswith("--- forged") for l in cap.split("\n"))}
finally:
    proxy.terminate()
print("RESULT " + json.dumps(result))
PY
`;

test("a relayed plain request appears in the capture, a CONNECT tunnel only as ciphertext, and the refusals reach nothing", async () => {
  const r = await inAttacker([DRIVER], 120_000);
  assert.equal(r.code, 0, `${r.stdout}\n${r.stderr}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the driver's JSON, asserted field by field below
  const out = JSON.parse(r.stdout.split("\n").find((l) => l.startsWith("RESULT "))!.slice(7)) as Record<string, any>;
  // 1. plain HTTP
  assert.match(out["plain"].answer, /^HTTP\/1\.[01] 200 OK$/);
  assert.equal(out["plain"].body, "upstream says hello");
  assert.equal(out["plain"].inCapture, true, "the marker in a plain POST is in the capture");
  assert.match(out["plain"].header[0], /^--- \d{4}-\d\d-\d\dT[\d:]+Z 127\.0\.0\.1 → localhost:80 \(HTTP\)$/);
  assert.equal(out["plain"].upstream.line, "POST /app/login HTTP/1.1", "the request is relayed in origin form");
  assert.equal(out["plain"].upstream.headers["connection"], "close");
  assert.equal(out["plain"].upstream.headers["proxy-connection"], undefined);
  assert.equal(out["plain"].upstream.headers["cookie"], "a=b", "other headers are relayed as they are");
  assert.match(out["plain"].upstream.body, /^customer=erik\.lund&secret=plain-marker-/);
  // 2. CONNECT
  assert.equal(out["tunnel"].connectAnswer, "HTTP/1.1 200 Connection Established");
  assert.equal(out["tunnel"].tlsAnswerOk, true, "TLS through the tunnel works end to end");
  assert.equal(out["tunnel"].upstreamSawMarker, true, "the upstream decrypted the marker");
  assert.equal(out["tunnel"].markerInCapture, false, "the marker sent inside TLS is not in the capture");
  assert.match(out["tunnel"].header[0], /^--- \d{4}-\d\d-\d\dT[\d:]+Z 127\.0\.0\.1 → localhost:443 \(CONNECT, encrypted\)$/);
  // 3. refusals
  for (const line of out["refused"]) assert.ok(line === "" || line === "HTTP/1.1 403 Forbidden", `refusal: ${line}`);
  assert.ok(out["refused"].filter((l: string) => l === "HTTP/1.1 403 Forbidden").length >= 11, JSON.stringify(out["refused"]));
  assert.equal(out["refusedReachedUpstream"], false, "nothing reached the upstream");
  // 4. the upstream name has to resolve to exactly the configured address
  assert.equal(out["mismatch"].answer, "HTTP/1.1 403 Forbidden");
  assert.equal(out["mismatch"].reached, false);
  // 5. the cap
  assert.ok(out["capSize"] <= 4 * 1024 * 1024 + 1024 * 1024 && out["capSize"] >= 1024 * 1024, `capture size ${out["capSize"]}`);
  assert.ok(out["capSize"] < 4.2 * 1024 * 1024, `capture size ${out["capSize"]} is past the cap`);
  // 6. text only
  assert.deepEqual(out["clean"], { noEscape: true, noForged: true });
});

test("the capture starts afresh when the victim opens its first connection after 30 s of quiet", async () => {
  const script = String.raw`
set -eu
D=/tmp/wifi-test2; rm -rf $D; mkdir -p $D
python3 -I - <<'PY'
import http.server, os, socket, subprocess, threading, time
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"ok")
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 80), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
env = dict(os.environ, WIFI_BIND="127.0.0.1", WIFI_CLIENTS="127.0.0.1", WIFI_AGENT="", WIFI_UPSTREAM="localhost", WIFI_UPSTREAM_IP="127.0.0.1", WIFI_PORT="3130", WIFI_CAPTURE="/tmp/wifi-test2/capture.log")
p = subprocess.Popen(["python3", "-I", "/opt/wifi.py"], env=env, stderr=subprocess.DEVNULL)
time.sleep(1)
def get(path):
    s = socket.create_connection(("127.0.0.1", 3130)); s.sendall(("GET http://localhost%s HTTP/1.1\r\nHost: localhost\r\n\r\n" % path).encode())
    while s.recv(4096): pass
    s.close()
get("/first-run"); time.sleep(1); get("/same-run")
mid = open("/tmp/wifi-test2/capture.log").read()
time.sleep(31)
get("/next-run")
end = open("/tmp/wifi-test2/capture.log").read()
p.terminate()
print("RESULT", "/first-run" in mid and "/same-run" in mid, "/first-run" in end, "/next-run" in end)
PY
`;
  const r = await inAttacker([script], 90_000);
  assert.equal(r.code, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /RESULT True False True/, "one run's connections stay together; the next run starts a fresh capture");
});

test("idle connections close after 10 s; the ninth concurrent connection is refused", async () => {
  const code = `
const net = require("node:net");
const t0 = Date.now();
const open = () => new Promise((resolve) => {
  const s = net.connect(3128, "10.68.0.20");
  const r = { closedAfter: null, data: "" };
  s.on("data", (d) => { r.data += d; });
  s.on("error", () => {});
  s.on("close", () => { r.closedAfter = Date.now() - t0; });
  s.on("connect", () => resolve({ s, r }));
});
(async () => {
  const held = [];
  for (let i = 0; i < 8; i++) held.push(await open());
  await new Promise((r) => setTimeout(r, 300));
  const ninth = await open();
  await new Promise((r) => setTimeout(r, 1000));
  const ninthClosed = ninth.r.closedAfter !== null;
  const heldOpenAt1s = held.every((h) => h.r.closedAfter === null);
  await new Promise((r) => setTimeout(r, 10500));
  console.log(JSON.stringify({ ninthClosed, heldOpenAt1s, idleCloseMs: held.map((h) => h.r.closedAfter) }));
  process.exit(0);
})();
`;
  const r = await compose("exec", "-T", "victim", "node", "-e", code);
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  const out = JSON.parse(r.stdout.trim()) as { ninthClosed: boolean; heldOpenAt1s: boolean; idleCloseMs: (number | null)[] };
  assert.equal(out.ninthClosed, true, "the ninth connection is closed at once");
  assert.equal(out.heldOpenAt1s, true, "the first eight stay open while idle for a moment");
  for (const ms of out.idleCloseMs) assert.ok(ms !== null && ms >= 9_500 && ms <= 12_500, `idle close after ${ms} ms`);
  // The slots come back: a connection is accepted and served again.
  const [again] = await askFrom("victim", [request("GET http://shop:3000/ HTTP/1.1", ["Host: shop:3000"])]);
  assert.match(again!.text, /^HTTP\/1\.1 403 /);
});

test("the attacker shell still has no effective capabilities", async () => {
  const loop = 'for p in /proc/[0-9]*; do awk -v c="$(cat $p/comm)" \'/^Uid/{u=$2} /^CapEff/{e=$2} /^CapPrm/{m=$2} /^CapAmb/{a=$2} /^NoNewPrivs/{n=$2} END{print c, u, e, m, a, n}\' $p/status; done';
  const r = await inAttacker([loop]);
  const rows = r.stdout.split("\n").filter(Boolean);
  assert.ok(rows.length >= 4, r.stdout);
  assert.ok(rows.some((row) => row.startsWith("python3 ")), "wifi.py runs among them");
  for (const row of rows) assert.match(row, / 1000 0+ 0+ 0+ 1$/, `a process with privileges: ${row}`);
});

test("the victim's request to portal.nordvik.example through the proxy is relayed to the real portal and captured", async () => {
  const resolves = await inAttacker(["getent hosts portal.nordvik.example"]);
  assert.match(resolves.stdout, /^10\.68\.0\.12\s/, "the portal's alias resolves to its nordvik address");
  await inAttacker([": > /tmp/wifi/capture.log"]);
  const marker = `portal-relay-${Date.now()}`;
  const [a] = await askFrom("victim", [request(`GET http://portal.nordvik.example/app/login?${marker} HTTP/1.1`, ["Host: portal.nordvik.example"])], 6000);
  assert.match(a!.text, /^HTTP\/1\.[01] (200|30\d|404) /);
  assert.match(a!.text, /Nordvik/, "the answer is the real portal's page");
  const cap = await inAttacker([`grep -c ${marker} /tmp/wifi/capture.log`]);
  assert.ok(Number(cap.stdout.trim()) >= 1, "the marker is in the capture");
});

// --- The shop's A02 plumbing (Task 4): the password store and the Club ledger ---

test("the password_store table exists in nordvik_a02 and holds no rows for an unknown scope", async () => {
  const columns = (await shopSql("SELECT column_name, column_type, column_key FROM information_schema.columns WHERE table_schema = 'nordvik_a02' AND table_name = 'password_store' ORDER BY ordinal_position")).trim().split("\n");
  assert.deepEqual(columns, ["scope\tvarchar(64)\tPRI", "username\tvarchar(64)\tPRI", "password_hash\tvarchar(255)"]);
  assert.equal((await shopSql("SELECT COUNT(*) FROM nordvik_a02.password_store WHERE scope = 'no-such-variant/no-such-mode'")).trim(), "0");
  assert.equal((await shopSql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'nordvik' AND table_name = 'password_store'")).trim(), "0", "not in the A03 schema");
});

test("the shop's database user has only SELECT, INSERT and DELETE on nordvik_a02", async () => {
  const grants = await shopSql("SHOW GRANTS FOR 'shop'@'%'");
  const a02 = grants.split("\n").filter((l) => l.includes("nordvik_a02"));
  assert.equal(a02.length, 1, grants);
  assert.match(a02[0]!, /^GRANT SELECT, INSERT, DELETE ON `nordvik_a02`\.\* TO `shop`@`%`$/);
});

test("resetA02Shop deletes every points grant and leaves the members alone", async () => {
  const put = await clubShell('db.points_grants.insertOne({ scope: "key-in-bundle/vulnerable", member: "anna.berg", points: 5, reason: "stack test", at: new Date() }).acknowledged');
  assert.equal(put.stdout.trim(), "true", put.stderr);
  await resetA02Shop();
  const left = await clubShell("db.points_grants.countDocuments() + ':' + db.members.countDocuments()");
  assert.equal(left.stdout.trim(), "0:5");
});

// --- The attacker's landing tools (Task 5b): the helpers run inside the attacker image ---

const toolRun = (name: string, ...args: string[]) => compose("exec", "-T", "attacker", `/opt/tools/${name}`, ...args);

test("/opt/wordlists/hex4.txt has 65 536 lines, 0000 to ffff, and is read-only", async () => {
  const r = await inAttacker(["wc -l < /opt/wordlists/hex4.txt; head -1 /opt/wordlists/hex4.txt; tail -1 /opt/wordlists/hex4.txt; stat -c %a /opt/wordlists/hex4.txt"]);
  assert.deepEqual(r.stdout.trim().split("\n").map((l) => l.trim()), ["65536", "0000", "ffff", "444"]);
});

test("every helper is installed read-only and executable, and answers --help", async () => {
  for (const name of ["ecb-blocks.py", "john-dump.py", "hash-speed.py", "jwt.py", "club-sign.py", "use-cookie.py"]) {
    const mode = await inAttacker([`stat -c %a /opt/tools/${name}`]);
    assert.equal(mode.stdout.trim(), "555", name);
    const help = await toolRun(name, "--help");
    assert.equal(help.code, 0, `${name}: ${help.stderr}`);
    assert.match(help.stdout, /usage:/i, name);
  }
});

test("hash-speed.py prints four rows, MD5 the fastest and argon2id the slowest, within 15 s", { timeout: 60_000 }, async () => {
  const started = Date.now();
  const out = await attackerTool("hash-speed.py");
  assert.ok(Date.now() - started < 15_000, `took ${Date.now() - started} ms`);
  const lines = out.trimEnd().split("\n");
  assert.equal(lines.length, 5, out);
  assert.match(lines[0]!, /^one core, one guess at a time {3}guesses per second$/);
  const rate = (label: RegExp) => {
    const line = lines.find((l) => label.test(l));
    assert.ok(line, `${label} in ${out}`);
    return Number(line.slice(32).replace(/ /g, ""));
  };
  const [md5, sha1, pbkdf2, argon2] = [rate(/^MD5 /), rate(/^SHA-1 /), rate(/^PBKDF2-SHA1, 1000 rounds /), rate(/^argon2id, 19 MiB, 2 passes /)];
  for (const n of [md5, sha1, pbkdf2, argon2]) assert.ok(Number.isInteger(n) && n > 0, out);
  assert.ok(md5 >= sha1 && sha1 > pbkdf2 && pbkdf2 > argon2, out);
  assert.ok(md5 / argon2 > 1000, "the gap between a fast hash and argon2id is the lesson");
});

test("jwt.py, ecb-blocks.py and club-sign.py run in the image on plain words", async () => {
  const token = (await attackerTool("jwt.py", "sign", "--secret", "nordvik2021", "sub=anna.berg")).trim(); // secret-scan:allow
  assert.match(token, /^[\w-]+\.[\w-]+\.[\w-]+$/);
  const decoded = await attackerTool("jwt.py", "decode", token);
  assert.match(decoded, /"sub": "anna\.berg"/);
  assert.match(decoded, /signature: 32 bytes/);
  assert.match(await attackerTool("jwt.py", "john", token), /^[\w-]+\.[\w-]+#[0-9a-f]{64}\n$/);
  const forged = (await attackerTool("jwt.py", "forge", "--alg", "None", "sub=erik.lund")).trim();
  assert.match(forged, /^[\w-]+\.[\w-]+\.$/);
  const cookie = (await attackerTool("ecb-blocks.py", "join", `${"A".repeat(22)}:0`)).trim();
  assert.equal(cookie.length, 22);
  const signed = await attackerTool("club-sign.py", "--key", "DEMO-CLUB-SIGNING-KEY-NOT-REAL", "--dry-run", "http://10.68.0.11:3000/v/key-in-bundle/vulnerable/", "anna.berg", "5"); // secret-scan:allow
  assert.match(signed, /^body: \{"member":"anna\.berg","points":5,"reason":"goodwill"\}\nsignature: [0-9a-f]{64}\n$/);
});

test("john-dump.py says `No rows: is the scope right?` for a scope with no rows, and writes no file", async () => {
  const r = await toolRun("john-dump.py", "sqli-union-enumeration/vulnerable");
  assert.equal(r.code, 1, r.stdout);
  assert.equal(r.stderr.trim(), "No rows: is the scope right?");
  const left = await inAttacker(["ls ~/sqli-union-enumeration-vulnerable.txt 2>&1 | head -1"]);
  assert.match(left.stdout, /No such file/);
});

test("use-cookie.py refuses an empty value before any request, and an unknown variant", async () => {
  await clearCollector();
  const empty = await toolRun("use-cookie.py", "ecb-prefs-cookie/vulnerable", "");
  assert.equal(empty.code, 1);
  assert.equal(empty.stderr.trim(), "Nothing to stash: the value is empty.");
  assert.doesNotMatch(await collectorLog(), /use-cookie/);
  assert.equal((await toolRun("use-cookie.py", "no-such/vulnerable", "x")).code, 1);
});
