// Unit tests for the 0.2.0 final fix wave: Reset clears the trace (F8), the reset timeout (C1),
// Send's messages and single limit (C2), trace parsing bounds (C3), the BOM (C4), target button
// contrast (C5), health probes without redirects (C7), the attacker's health (F10) and the
// resetter's socket check (F2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicApp } from "../../presenter/src/app.ts";
import { loadConfig } from "../../presenter/src/config.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { parseVariant } from "../../presenter/src/content/parse.ts";
import { checkServices } from "../../presenter/src/health.ts";
import { RESET_BUDGET_PER_SERVICE_MS, createResetClient } from "../../presenter/src/reset.ts";
import { MAX_TERMINAL_TEXT } from "../../presenter/src/terminal.ts";
import { TraceStore } from "../../presenter/src/trace/store.ts";
import { STILL_RUNNING_NOTE, sendOutcome, sendResultText } from "../../presenter/client/send-status.ts";
import { parseTraceData } from "../../presenter/client/trace-panel.ts";
import { createDockerApi } from "../../resetter/src/docker.ts";
import type { TraceEvent } from "../../packages/trace/src/types.ts";
import { FIXTURE_CONTENT, FIXTURE_LABS, ROOT_PACKAGE_JSON, VARS, listen, makeDeps, noKeys } from "../helpers/presenter.ts";

const config = loadConfig({}, ROOT_PACKAGE_JSON);
const catalog = await loadCatalog(FIXTURE_CONTENT, VARS, FIXTURE_LABS);
const ev = (variant: string, n = 1): TraceEvent => ({ service: "shop", variant, mode: "vulnerable", kind: "sql", detail: `q${n}`, at: n });
const json = (base: string, path: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { origin: config.presenterOrigin, "content-type": "application/json" }, body: JSON.stringify(body) });

// ---- F8: Reset clears the trace of the variants whose target was reset -------------------------

test("TraceStore.clear drops one variant's history and keeps the others", () => {
  const s = new TraceStore();
  s.add(ev("a"));
  s.add(ev("b"));
  s.clear("a");
  assert.deepEqual(s.recent("a"), []);
  assert.equal(s.recent("b").length, 1);
});

test("a successful reset clears the trace of every variant on a restarted service, and only those", async () => {
  for (const [restarted, cleared] of [[["mysql", "shop"], true], [["intranet"], false]] as const) {
    const deps = await makeDeps({ reset: async () => ({ restarted: [...restarted] }) });
    deps.traces.add(ev("sqli-auth-bypass"));
    const app = await listen(createPublicApp(deps));
    try {
      const r = await json(app.base, "/api/reset", { scope: { kind: "all" } });
      assert.equal(r.status, 200);
      assert.equal(deps.traces.recent("sqli-auth-bypass").length, cleared ? 0 : 1, restarted.join(","));
    } finally {
      await app.close();
    }
  }
});

test("a failed reset keeps the trace", async () => {
  const deps = await makeDeps({ reset: () => Promise.reject(new Error("down")) });
  deps.traces.add(ev("sqli-auth-bypass"));
  const app = await listen(createPublicApp(deps));
  try {
    assert.equal((await json(app.base, "/api/reset", { scope: { kind: "all" } })).status, 502);
    assert.equal(deps.traces.recent("sqli-auth-bypass").length, 1);
  } finally {
    await app.close();
  }
});

// ---- C1: a reset that outlasts the request timeout is reported as slow, not unreachable ----------

test("a resetter that doesn't answer in time is reported as taking longer, with status 504", async () => {
  const hang = ((url: string, init?: RequestInit) =>
    url.startsWith("http://10.66.0.20:7000")
      ? new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))
      : Promise.resolve(new Response("ok"))) as unknown as typeof fetch;
  const reset = createResetClient("http://10.66.0.20:7000", config.services, catalog, hang, { requestTimeoutMs: 20, pollMs: 1 });
  await assert.rejects(reset({ kind: "variant", id: "sqli-auth-bypass" }), (err: unknown) => {
    const e = err as { status?: number; message?: string };
    return e.status === 504 && /taking longer than expected; it may still finish/.test(e.message ?? "") && !/unreachable/.test(e.message ?? "");
  });
});

test("the default request budget covers the resetter's worst case for every service it restarts", () => {
  // The resetter: one Docker restart call (up to 30 s) plus up to 90 s to become ready, per service, in turn.
  assert.ok(RESET_BUDGET_PER_SERVICE_MS >= 30_000 + 90_000);
});

test("POST /api/reset passes a 504 through", async () => {
  const deps = await makeDeps({ reset: () => Promise.reject(Object.assign(new Error("slow"), { status: 504 })) });
  const app = await listen(createPublicApp(deps));
  try {
    assert.equal((await json(app.base, "/api/reset", { scope: { kind: "all" } })).status, 504);
  } finally {
    await app.close();
  }
});

// ---- C2: Send's messages and one length limit ----------------------------------------------------

test("each Send outcome has its own message", () => {
  assert.match(sendResultText(204), /^Sent/);
  // Type mode: the command was typed and run, but still ran after the keys service's wait.
  assert.equal(sendResultText(200), "Sent, still running; press Ctrl+C in the terminal before the next command");
  assert.equal(sendResultText(400), "Not sent: that text can't be sent to the terminal");
  assert.equal(sendResultText(409), "Not sent: the terminal is busy typing");
  assert.equal(sendResultText(502), "Not sent: the attacker terminal isn't reachable");
  assert.match(sendResultText(403), /^Not sent: the presenter refused/);
  assert.notEqual(sendResultText(403), sendResultText(502));
  assert.match(sendResultText(500), /500/);
});

// A type run whose command still runs after keys.py's 90 s wait was typed and run: it counts as sent, so the
// guided step ends done (with a note) and Next moves on; the next type run is then refused with "still running".
test("a type run answered 200 running is sent, with a note; a 409 still running is not, and says to press Ctrl+C", () => {
  assert.deepEqual(sendOutcome(204, null), { sent: true, label: "Sent — go to the terminal", note: null });
  assert.deepEqual(sendOutcome(200, null), { sent: true, label: sendResultText(200), note: STILL_RUNNING_NOTE });
  assert.equal(STILL_RUNNING_NOTE, "Done, still running; press Ctrl+C in the terminal before the next command");
  assert.deepEqual(sendOutcome(409, "the command before is still running"), {
    sent: false,
    label: "Not sent: the command before is still running (press Ctrl+C in the terminal)",
    note: null,
  });
  assert.deepEqual(sendOutcome(409, "the terminal is busy typing"), { sent: false, label: "Not sent: the terminal is busy typing", note: null });
  assert.equal(sendOutcome(502, null).sent, false);
});

test("the Send route accepts exactly MAX_TERMINAL_TEXT characters", async () => {
  const sent: string[] = [];
  const deps = await makeDeps({ keys: noKeys({ send: async (t) => void sent.push(t) }) });
  const app = await listen(createPublicApp(deps));
  try {
    assert.equal((await json(app.base, "/api/terminal/send", { text: "x".repeat(MAX_TERMINAL_TEXT) })).status, 204);
    assert.equal((await json(app.base, "/api/terminal/send", { text: "x".repeat(MAX_TERMINAL_TEXT + 1) })).status, 400);
    assert.equal((await json(app.base, "/api/terminal/send", { text: "a\u0007" })).status, 400, "validated before the keys service");
    assert.equal(sent.length, 1);
  } finally {
    await app.close();
  }
});

// ---- C3: trace rows with an out-of-range time are dropped, not thrown on ---------------------------

test("parseTraceData drops events whose time is outside the Date range", () => {
  const base = { service: "shop", variant: "v", mode: "vulnerable", kind: "sql", detail: "x" };
  assert.ok(parseTraceData(JSON.stringify({ ...base, at: Date.now() })));
  assert.equal(parseTraceData(JSON.stringify({ ...base, at: 1e300 })), null);
  assert.equal(parseTraceData(JSON.stringify({ ...base, at: -8.65e15 })), null);
  assert.equal(parseTraceData("not json"), null);
});

// ---- C4: content saved with a UTF-8 BOM loads ------------------------------------------------------

test("parseVariant accepts a leading UTF-8 byte order mark", () => {
  const file = join(FIXTURE_CONTENT, "A03/sql-injection/auth-bypass.md");
  const source = readFileSync(file, "utf8");
  assert.deepEqual(parseVariant(`\uFEFF${source}`, file), parseVariant(source, file));
});

// ---- C5: target buttons are readable in both colour schemes ----------------------------------------

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
const vars = (block: string) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));

test("every target stylesheet is always light, has its own brand colour, and buttons keep 4.5:1 contrast", () => {
  for (const path of ["targets/shop/src/public/nordvik.css", "targets/portal/src/public/nordvik.css", "targets/intranet/www/nordvik.css"]) {
    const css = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    // Nordvik's apps look like ordinary company sites: light only, so the Victim pane never looks like the terminal.
    assert.doesNotMatch(css, /prefers-color-scheme/, `${path}: no dark mode`);
    const v = vars(/^:root\s*\{([^}]*)\}/m.exec(css)![1]!);
    assert.ok(v["accent"] && v["on-accent"] && v["bg"], `${path}: --bg, --accent and --on-accent are set`);
    assert.ok(luminance(v["bg"]!) > 0.9, `${path}: the page is white or nearly so (${v["bg"]})`);
    assert.notEqual(v["accent"], "#1f5f7a", `${path}: the accent is Nordvik's, not the lab's fjord blue`);
    const ratio = contrast(v["accent"]!, v["on-accent"]!);
    assert.ok(ratio >= 4.5, `${path}: button contrast ${ratio.toFixed(2)}:1`);
    assert.ok(contrast(v["ink"]!, v["bg"]!) >= 7, `${path}: body text contrast`);
    assert.ok(contrast(v["muted"]!, v["bg"]!) >= 4.5, `${path}: muted text contrast`);
    const button = /^button\s*\{([^}]*)\}/m.exec(css)?.[1];
    if (button) assert.match(button, /color:\s*var\(--on-accent\)/, `${path}: buttons use --on-accent`);
  }
});

// ---- C7: health probes never follow a redirect -------------------------------------------------------

test("a health URL that redirects counts as not running, and the redirect is not followed", async () => {
  let followed = false;
  const elsewhere = createServer((_req, res) => {
    followed = true;
    res.end("ok");
  });
  await new Promise<void>((r) => elsewhere.listen(0, "127.0.0.1", r));
  const to = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/`;
  const redirecting = createServer((_req, res) => {
    res.writeHead(302, { location: to });
    res.end();
  });
  await new Promise<void>((r) => redirecting.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${(redirecting.address() as AddressInfo).port}/healthz`;
    assert.deepEqual(await checkServices([{ name: "shop", healthUrl: url }]), { shop: false });
    assert.equal(followed, false);
  } finally {
    redirecting.close();
    elsewhere.close();
  }
});

// ---- F10: the attacker box has a health entry -------------------------------------------------------

test("the config probes the attacker's terminal on its front address", () => {
  assert.equal(config.attackerHealthUrl, "http://10.67.0.20:7681/");
  assert.equal(loadConfig({ ATTACKER_HEALTH_URL: "http://x:1/" }, ROOT_PACKAGE_JSON).attackerHealthUrl, "http://x:1/");
});

test("the variant page shows the attacker's not-running state and a connecting placeholder", async () => {
  const up = await listen(createPublicApp(await makeDeps()));
  const down = await listen(createPublicApp(await makeDeps({ health: async () => ({ shop: true, portal: true, intranet: true, attacker: false }) })));
  try {
    const running = await (await fetch(`${up.base}/v/sqli-auth-bypass?step=2`)).text();
    assert.match(running, /<iframe [^>]*data-terminal/);
    assert.match(running, /data-terminal-loading[^>]*>Connecting to the attacker terminal…</);
    const stopped = await (await fetch(`${down.base}/v/sqli-auth-bypass?step=2`)).text();
    assert.doesNotMatch(stopped, /<iframe [^>]*data-terminal/);
    assert.ok(stopped.includes("The attacker box isn't running."));
    assert.match(stopped, /<figure class="cmd"[^>]*>.*docker compose up -d attacker/s);
    assert.match(stopped, /<iframe [^>]*data-victim/, "the victim is still shown");
  } finally {
    await up.close();
    await down.close();
  }
});

// ---- F2: the resetter proves it can use the Docker socket ------------------------------------------

test("DockerApi.ping succeeds on an answering engine and fails on a socket it may not open", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ping-"));
  const socketPath = join(dir, "docker.sock");
  let failing = false;
  const engine = createServer((req, res) => {
    res.statusCode = failing ? 500 : req.url === "/_ping" ? 200 : 404;
    res.end("OK");
  });
  await new Promise<void>((r) => engine.listen(socketPath, r));
  try {
    await createDockerApi(socketPath).ping();
    await assert.rejects(createDockerApi(join(dir, "missing.sock")).ping());
    failing = true;
    await assert.rejects(createDockerApi(socketPath).ping(), /ping answered 500/);
    failing = false;
    if (process.platform === "linux" && process.getuid?.() !== 0) {
      // Like a socket whose group the resetter lacks (Linux checks the socket's mode on connect;
      // macOS doesn't, so this part runs on Linux, as in CI). A socket never connected to: Node's default agent
      // keeps connections alive, so the pings above would reuse theirs and never connect again.
      const denied = createServer((_req, res) => res.end("OK"));
      const deniedPath = join(dir, "denied.sock");
      await new Promise<void>((r) => denied.listen(deniedPath, r));
      try {
        chmodSync(deniedPath, 0o000);
        await assert.rejects(createDockerApi(deniedPath).ping(), /EACCES/);
      } finally {
        denied.close();
      }
    }
  } finally {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- C10: container files keep LF line endings on a Windows checkout ---------------------------------

test(".gitattributes pins LF for the files the containers run or read", () => {
  const attrs = readFileSync(new URL("../../.gitattributes", import.meta.url), "utf8");
  for (const pattern of ["*.sh", "*.py", "*.php", "*.conf", "*.ini", "*.template", "Dockerfile"]) {
    assert.match(attrs, new RegExp(`^${pattern.replace(/[.*]/g, (c) => `\\${c}`)} text eol=lf$`, "m"), pattern);
  }
});
