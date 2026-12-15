// CI/CD lab, the forge's git bridge (Task 2, P-F3): http-backend's environment is exactly the allowed one, every git
// process is bounded in time and output, a push's ref commands are read before its pack, and a refused push is
// answered in receive-pack's own report-status, with or without side-band.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FLUSH,
  GIT_TIMEOUT_MS,
  MAX_COMMANDS,
  PUSH_MAX,
  cgiEnv,
  parseCgiResponse,
  parseReceiveCommands,
  pkt,
  reportRefusal,
  runBounded,
} from "../../targets/forge/src/git.ts";
import { ZERO_SHA } from "../../targets/forge/src/variants/mode.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

test("the bounds: a push of at most 256 KiB, 10 s per git process, 20 ref commands", () => {
  assert.equal(PUSH_MAX, 256 * 1024);
  assert.equal(GIT_TIMEOUT_MS, 10_000);
  assert.equal(MAX_COMMANDS, 20);
});

test("cgiEnv is PATH, the project root, export-all, the account and the CGI variables, and nothing of the server's own environment", () => {
  process.env["FORGE_TEST_SECRET"] = "DEMO-SHOULD-NOT-LEAK-NOT-REAL"; // secret-scan:allow
  const env = cgiEnv("/tmp/forge/repos", {
    method: "POST",
    pathInfo: "/forge-selftest-vulnerable.git/git-receive-pack",
    query: "",
    contentType: "application/x-git-receive-pack-request",
    contentLength: 123,
    gitProtocol: "version=2",
    remoteUser: "selftest",
    remoteAddr: "10.68.0.20",
  });
  assert.deepEqual(Object.keys(env).sort(), [
    "CONTENT_LENGTH", "CONTENT_TYPE", "GATEWAY_INTERFACE", "GIT_HTTP_EXPORT_ALL", "GIT_PROJECT_ROOT", "HTTP_GIT_PROTOCOL",
    "PATH", "PATH_INFO", "QUERY_STRING", "REMOTE_ADDR", "REMOTE_USER", "REQUEST_METHOD", "SERVER_PROTOCOL",
  ]);
  assert.equal(env["GIT_PROJECT_ROOT"], "/tmp/forge/repos");
  assert.equal(env["REMOTE_USER"], "selftest");
  assert.equal(env["CONTENT_LENGTH"], "123");
  assert.ok(!Object.values(env).some((v) => v.includes("SHOULD-NOT-LEAK")));
  delete process.env["FORGE_TEST_SECRET"];
  // No account: no REMOTE_USER (http-backend then refuses pushes); a strange Git-Protocol or encoding is dropped.
  const anon = cgiEnv("/r", { method: "GET", pathInfo: "/x.git/info/refs", query: "service=git-upload-pack", remoteAddr: "1.2.3.4", gitProtocol: "version=2\nX: y", contentEncoding: "br" });
  assert.equal(anon["REMOTE_USER"], undefined);
  assert.equal(anon["HTTP_GIT_PROTOCOL"], undefined);
  assert.equal(anon["HTTP_CONTENT_ENCODING"], undefined);
  assert.equal(cgiEnv("/r", { method: "POST", pathInfo: "/x", query: "", remoteAddr: "1.2.3.4", contentEncoding: "gzip" })["HTTP_CONTENT_ENCODING"], "gzip");
});

test("runBounded gets exactly the env it is given, kills a process past its time and one past its output, with its group", async () => {
  const env = await runBounded("sh", ["-c", "env"], { env: { PATH: "/usr/bin:/bin", ONLY: "this" } });
  assert.equal(env.code, 0);
  const keys = env.stdout.toString().trim().split("\n").map((l) => l.split("=")[0]).filter((k) => k !== "PWD" && k !== "SHLVL" && k !== "_").sort();
  assert.deepEqual(keys, ["ONLY", "PATH"]);
  const t0 = performance.now();
  const slow = await runBounded("sh", ["-c", "sleep 30 & sleep 30; wait"], { env: { PATH: "/usr/bin:/bin" }, timeoutMs: 300 });
  assert.ok(performance.now() - t0 < 5_000, "killed on time, its child included (else close waits for the pipes)");
  assert.equal(slow.timedOut, true);
  assert.equal(slow.code, null);
  const loud = await runBounded("sh", ["-c", "yes"], { env: { PATH: "/usr/bin:/bin" }, maxOutput: 10_000 });
  assert.equal(loud.overflow, true);
  assert.equal(loud.code, null);
  assert.equal(loud.stdout.length, 10_000);
  const input = await runBounded("cat", [], { env: { PATH: "/usr/bin:/bin" }, input: Buffer.from("piped") });
  assert.equal(input.stdout.toString(), "piped");
  assert.equal((await runBounded("/nonexistent/program", [], { env: {} })).code, null);
});

/** A receive-pack body: the commands as pkt-lines (the first with capabilities), a flush and a fake pack. */
function body(cmds: [string, string, string][], caps = "report-status side-band-64k agent=git/2.54") {
  const lines = cmds.map(([o, n, r], i) => pkt(`${o} ${n} ${r}${i === 0 ? `\0${caps}` : ""}\n`));
  return Buffer.concat([...lines, FLUSH, Buffer.from("PACK\0\0\0\x02rest-of-the-pack")]);
}

test("parseReceiveCommands reads create, update and delete before the pack, with the capabilities", () => {
  const r = parseReceiveCommands(body([[ZERO_SHA, A, "refs/heads/feature"], [A, B, "refs/heads/main"], [C, ZERO_SHA, "refs/tags/old"]]));
  assert.ok(r);
  assert.deepEqual(r.commands, [
    { ref: "refs/heads/feature", old: ZERO_SHA, new: A, kind: "create" },
    { ref: "refs/heads/main", old: A, new: B, kind: "update" },
    { ref: "refs/tags/old", old: C, new: ZERO_SHA, kind: "delete" },
  ]);
  assert.deepEqual(r.capabilities, ["report-status", "side-band-64k", "agent=git/2.54"]);
  // shallow lines come first and are skipped.
  const shallow = Buffer.concat([pkt(`shallow ${C}\n`), body([[A, B, "refs/heads/main"]])]);
  assert.equal(parseReceiveCommands(shallow)?.commands.length, 1);
});

test("parseReceiveCommands refuses what is not a push's commands", () => {
  assert.equal(parseReceiveCommands(Buffer.from("")), null, "empty");
  assert.equal(parseReceiveCommands(FLUSH), null, "no command");
  assert.equal(parseReceiveCommands(Buffer.from("zzzz")), null, "not hex");
  assert.equal(parseReceiveCommands(pkt(`${A} ${B} refs/heads/main\n`)), null, "no flush");
  assert.equal(parseReceiveCommands(Buffer.concat([Buffer.from("00ff"), Buffer.from("short")])), null, "length past the body");
  assert.equal(parseReceiveCommands(body([[ZERO_SHA, ZERO_SHA, "refs/heads/x"]])), null, "zero to zero");
  assert.equal(parseReceiveCommands(body([[A, B, "refs/heads/x"], [B, C, "refs/heads/x"]])), null, "a ref twice");
  assert.equal(parseReceiveCommands(Buffer.concat([pkt("push-cert\0report-status\n"), FLUSH])), null, "a push certificate");
  assert.equal(parseReceiveCommands(body([["xyz", B, "refs/heads/x"]])), null, "a short sha");
  // Packets git reads differently from a command line: refused, never skipped.
  const second = (line: string) => Buffer.concat([pkt(`${A} ${B} refs/heads/main\0report-status\n`), pkt(line), FLUSH]);
  assert.equal(parseReceiveCommands(second(`${B} ${C} refs/heads/other\0side-band-64k\n`)), null, "capabilities on a later line");
  assert.equal(parseReceiveCommands(Buffer.concat([pkt(`${A} ${B} refs/heads/main\n`), Buffer.from("0001"), FLUSH])), null, "a delim packet");
  assert.equal(parseReceiveCommands(Buffer.concat([pkt(`${A} ${B} refs/heads/main\n`), Buffer.from("0004"), FLUSH])), null, "an empty packet");
  assert.equal(parseReceiveCommands(body([[A.toUpperCase(), B, "refs/heads/x"]])), null, "upper-case hex");
  const many = Array.from({ length: MAX_COMMANDS + 1 }, (_, i) => [ZERO_SHA, A, `refs/heads/b${i}`] as [string, string, string]);
  assert.equal(parseReceiveCommands(body(many)), null, "more than 20 commands");
  assert.equal(parseReceiveCommands(body(many.slice(0, MAX_COMMANDS)))?.commands.length, MAX_COMMANDS);
});

test("reportRefusal answers every command with ng, the refused ref with its reason, in side-band when asked", () => {
  const commands = parseReceiveCommands(body([[A, B, "refs/heads/main"], [ZERO_SHA, C, "refs/heads/feature"]]))!.commands;
  const reasons = new Map([["refs/heads/main", "main requires an approved pull request"]]);
  const plain = reportRefusal(commands, reasons, { sideband: false }).toString("latin1");
  assert.equal(plain, `${pkt("unpack ok\n")}${pkt("ng refs/heads/main main requires an approved pull request\n")}${pkt("ng refs/heads/feature not applied: another ref of this push was refused\n")}0000`);
  const banded = reportRefusal(commands, reasons, { sideband: "side-band-64k", message: "Nordvik Git: main is protected." });
  // Channel 2 first (git prints it as remote: …), then the report on channel 1, then a flush.
  const first = parseInt(banded.subarray(0, 4).toString("ascii"), 16);
  assert.equal(banded[4], 2);
  assert.equal(banded.subarray(5, first).toString(), "Nordvik Git: main is protected.\n");
  const second = parseInt(banded.subarray(first, first + 4).toString("ascii"), 16);
  assert.equal(banded[first + 4], 1);
  assert.equal(banded.subarray(first + 5, first + second).toString("latin1"), plain);
  assert.equal(banded.subarray(first + second).toString(), "0000");
  // A reason can't break the report: control characters are spaces.
  const evil = reportRefusal(commands.slice(0, 1), new Map([["refs/heads/main", "bad\n0000ok refs/heads/main"]]), { sideband: false }).toString("latin1");
  assert.ok(!evil.includes("\n0000ok"), evil);
});

test("parseCgiResponse splits http-backend's status, headers and body", () => {
  const ok = parseCgiResponse(Buffer.from("Expires: Fri, 01 Jan 1980 00:00:00 GMT\r\nContent-Type: application/x-git-upload-pack-advertisement\r\n\r\n001e# service=git-upload-pack\n"));
  assert.equal(ok?.status, 200);
  assert.deepEqual(ok?.headers.map(([k]) => k), ["Expires", "Content-Type"]);
  assert.equal(ok?.body.toString(), "001e# service=git-upload-pack\n");
  const denied = parseCgiResponse(Buffer.from("Status: 403 Forbidden\nContent-Type: text/plain\n\nno"));
  assert.equal(denied?.status, 403);
  assert.equal(denied?.body.toString(), "no");
  assert.equal(parseCgiResponse(Buffer.from("no header end")), null);
  assert.equal(parseCgiResponse(Buffer.from("Status: abc\r\n\r\n")), null);
});
