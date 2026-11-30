import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { curlArgs, curlEnv } from "../../targets/fetcher/src/curl.ts";
import { safeFetch } from "../../targets/fetcher/src/safe-fetch.ts";
import { fixed } from "../../targets/fetcher/src/variants/ssrf-file-read/fixed.ts";
import { naive } from "../../targets/fetcher/src/variants/ssrf-file-read/naive.ts";

// ssrf-file-read: curl speaks file://. Naive checks only that the link ends in an image extension, so a
// fragment satisfies it and curl drops the fragment. Fixed is the shared safeFetch with the logo allowlist.

const hasCurl = (() => {
  try {
    execFileSync("curl", ["-V"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const req = (url: string) => ({ variant: "ssrf-file-read", mode: "naive" as const, feature: "logo" as const, customer: "anna.berg", url });
const NOT_IMAGE = "Logos must be PNG, JPEG or GIF files.";
const source = (mode: string) => readFileSync(new URL(`../../targets/fetcher/src/variants/ssrf-file-read/${mode}.ts`, import.meta.url), "utf8");

test("naive: a link that does not end in an image extension is refused, before any fetch", async () => {
  for (const url of ["file:///proc/self/environ", "file:///etc/passwd", "http://www.fjallgear.example/img/logo.png?x=1", "file:///etc/passwd.txt"]) {
    const r = await naive(req(url));
    assert.deepEqual([r.kind, r.kind === "refused" && r.message], ["refused", NOT_IMAGE], url);
    assert.ok(r.trace.every((t) => t.kind === "note"), `no fetch line for ${url}`);
  }
});

test("naive: the regex is the brief's, and #.png passes it", () => {
  assert.ok(source("naive").includes("if (!/\\.(png|jpe?g|gif)$/i.test(url))"), "the check as written in the brief");
  assert.ok(/\.(png|jpe?g|gif)$/i.test("file:///proc/self/environ#.png"));
  assert.ok(!/\.(png|jpe?g|gif)$/i.test("file:///proc/self/environ"));
});

test("naive: with #.png curl drops the fragment and reads the file", { skip: !hasCurl && "no curl here" }, async () => {
  const r = await naive(req("file:///etc/hosts#.png"));
  assert.equal(r.kind, "logo");
  assert.ok(r.kind === "logo" && r.notImage && /localhost/.test(r.notImage.text ?? ""), JSON.stringify(r).slice(0, 300));
  assert.ok(r.trace.some((t) => t.detail === "naive filter: the link ends in an image extension → allowed"), JSON.stringify(r.trace));
});

test("vulnerable and naive give curl no arguments of their own: never -K, --config, --next, -:, --url or --proto*", () => {
  assert.deepEqual(source("vulnerable").match(/runCurl\([^,)]*/g), ["runCurl([]"]);
  assert.equal(source("naive").match(/runCurl\(/g), null, "naive calls vulnerable, which passes none");
  const args = curlArgs([], "file:///etc/passwd", { follow: true });
  for (const bad of ["-K", "--config", "--next", "-:", "--proto", "--proto-default", "--proto-redir"]) assert.ok(!args.includes(bad), bad);
  assert.equal(args.filter((a) => a === "--url").length, 1);
});

test("curlEnv: the child gets the worker's own environment, without proxy, curl or loader variables", () => {
  const env = curlEnv({
    PATH: "/usr/local/sbin:/usr/bin",
    LEDGERLY_API_KEY: "DEMO-LEDGERLY-API-KEY-NOT-REAL", // secret-scan:allow
    HOSTNAME: "abc",
    http_proxy: "http://x",
    HTTPS_PROXY: "http://x",
    ALL_PROXY: "x",
    NO_PROXY: "x",
    CURL_HOME: "/x",
    CURL_CA_BUNDLE: "/x",
    SSL_CERT_FILE: "/x",
    LD_PRELOAD: "/x",
    NODE_OPTIONS: "--x",
  });
  assert.deepEqual(env, { PATH: "/usr/local/sbin:/usr/bin", LEDGERLY_API_KEY: "DEMO-LEDGERLY-API-KEY-NOT-REAL", HOSTNAME: "abc" }); // secret-scan:allow
  assert.deepEqual(curlEnv({}), { PATH: "/usr/local/bin:/usr/bin:/bin" });
  // An allowlist: a name the worker does not declare is never passed, whatever it is called.
  for (const name of ["SSLKEYLOGFILE", "OPENSSL_CONF", "HOSTALIASES", "http_proxy", "RES_OPTIONS", "LOCALDOMAIN", "SOME_NEW_VARIABLE"]) assert.ok(!(name in curlEnv({ [name]: "x" })), name);
  const declared = { HOSTNAME: "h", HOME: "/h", NODE_ENV: "production", NODE_VERSION: "1", YARN_VERSION: "2", FETCHER_LISTEN: "a", FETCHER_CLIENTS: "b", CACHE_URL: "redis://c" };
  assert.deepEqual(curlEnv(declared), { PATH: "/usr/local/bin:/usr/bin:/bin", ...declared });
});

test("curlEnv: the Ledgerly key comes right after PATH, so the file-read lesson's short Victim pane shows it unscrolled", () => {
  const env = curlEnv({ CACHE_URL: "redis://c", HOSTNAME: "h", LEDGERLY_API_KEY: "DEMO-LEDGERLY-API-KEY-NOT-REAL", PATH: "/p" }); // secret-scan:allow
  assert.deepEqual(Object.keys(env), ["PATH", "LEDGERLY_API_KEY", "HOSTNAME", "CACHE_URL"]);
});

test("fixed: file: and FILE: are refused by the scheme check before any resolution or connection", async () => {
  for (const url of ["file:///etc/passwd", "FILE:///etc/passwd", "file:///proc/self/environ#.png", "file://localhost/etc/passwd"]) {
    const calls: string[] = [];
    const r = await safeFetch(
      new URL(url),
      { hosts: ["www.fjallgear.example", "www.ledgerly.example"], maxBytes: 512 * 1024 },
      {
        resolve: async (h) => (calls.push(`resolve ${h}`), { refused: "x" }),
        get: async () => (calls.push("get"), Promise.reject(new Error("opened"))),
      },
    );
    assert.equal(r.kind, "refused", url);
    assert.deepEqual(calls, [], `${url}: no resolution, no connection`);
    const h = await fixed({ ...req(url), mode: "fixed" });
    assert.deepEqual([h.kind, h.kind === "refused" && h.message], ["refused", "We import logos from www.fjallgear.example and www.ledgerly.example."], url);
    assert.ok(h.trace.some((t) => t.detail === "fixed: the scheme file: is not allowed → refused"), JSON.stringify(h.trace));
  }
});
