import { test } from "node:test";
import assert from "node:assert/strict";
import { compose } from "./helpers.ts";

// Runtime counterpart of test/containment/compose-config.test.ts: checks the running stack.

const nodeFetch = (url: string, ms = 3000) =>
  `fetch(${JSON.stringify(url)},{signal:AbortSignal.timeout(${ms})}).then(r=>{console.log("STATUS "+r.status);process.exit(0)},e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`;
const fromShop = (url: string) => compose("exec", "-T", "shop", "node", "-e", nodeFetch(url));

/** The attacker's address on the `nordvik` network, read from inside the container. */
async function attackerNordvikIp(): Promise<string> {
  const r = await compose("exec", "-T", "attacker", "ip", "-4", "-o", "addr", "show");
  const ips = [...r.stdout.matchAll(/inet (10\.68\.0\.\d+)\//g)].map((m) => m[1]!);
  assert.equal(ips.length, 1, `attacker nordvik address in: ${r.stdout}`);
  return ips[0]!;
}

test("a target cannot reach the internet", async () => {
  const r = await fromShop("http://1.1.1.1");
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAILED/);
});

test("the attacker cannot reach the internet", async () => {
  const r = await compose("exec", "-T", "attacker", "curl", "-s", "-m", "3", "http://1.1.1.1");
  assert.notEqual(r.code, 0);
});

test("a target cannot reach the host", async () => {
  const r = await fromShop("http://host.docker.internal");
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAILED/);
});

test("a target cannot reach the terminal or the keys service on the attacker's nordvik address", async () => {
  const ip = await attackerNordvikIp();
  for (const port of [7681, 7001]) {
    const r = await fromShop(`http://${ip}:${port}/`);
    assert.notEqual(r.code, 0, `${ip}:${port} answered: ${r.stdout}`);
    assert.match(r.stdout, /FAILED/);
  }
});

test("a target cannot reach the attacker's front address", async () => {
  for (const port of [7681, 7001]) {
    const r = await fromShop(`http://10.67.0.20:${port}/`);
    assert.notEqual(r.code, 0, `10.67.0.20:${port} answered: ${r.stdout}`);
  }
});

test("a target cannot use the gateway to reach the terminal or the presenter", async () => {
  const r = await fromShop("http://gateway:8090/");
  assert.match(r.stdout, /STATUS 403/);
  const p = await fromShop("http://gateway:8080/");
  assert.match(p.stdout, /STATUS 403/);
});

test("the gateway publishes only on 127.0.0.1", async () => {
  const r = await compose("port", "gateway", "8080");
  assert.equal(r.stdout.trim(), "127.0.0.1:8080");
});
