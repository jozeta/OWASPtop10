import { test } from "node:test";
import assert from "node:assert/strict";
import { compose } from "./helpers.ts";

// The A10 stand-in services, each asked on its own address from inside its own container: nothing on
// nordvik can reach them, by design (R1, R2).

/** A command to Redis on its backend address, as the fetch worker would reach it. Output is reply text. */
async function redis(...args: string[]): Promise<string> {
  const r = await compose("exec", "-T", "redis", "redis-cli", "-h", "10.69.0.21", ...args);
  return `${r.stdout}${r.stderr}`.trim();
}

test("redis: PING answers PONG", async () => {
  assert.equal(await redis("PING"), "PONG");
});

test("redis: CONFIG SET dir /tmp is refused with NOPERM", async () => {
  // The first step of every Redis-to-file attack (a web shell, a cron file, an SSH key) is refused (R5).
  assert.match(await redis("CONFIG", "SET", "dir", "/tmp"), /^NOPERM\b/);
  assert.match(await redis("CONFIG", "SET", "dbfilename", "x.php"), /^NOPERM\b/);
});

test("redis: KEYS, MODULE LIST, DEBUG, REPLICAOF and SAVE are refused with NOPERM", async () => {
  for (const cmd of [["KEYS", "*"], ["MODULE", "LIST"], ["REPLICAOF", "198.51.100.20", "6379"], ["SAVE"], ["FLUSHALL"], ["SHUTDOWN"], ["MIGRATE", "198.51.100.20", "6379", "k", "0", "100"]]) {
    assert.match(await redis(...cmd), /^NOPERM\b/, cmd.join(" "));
  }
  // DEBUG and MODULE LOAD are refused one step before the ACL (which denies them too, as @dangerous):
  // enable-debug-command no and enable-module-command no.
  assert.match(await redis("DEBUG", "SLEEP", "0"), /^ERR DEBUG command not allowed\b/);
  assert.match(await redis("MODULE", "LOAD", "/tmp/x.so"), /^ERR MODULE command not allowed\b/);
  assert.equal(await redis("PING"), "PONG", "and redis is still up");
});

test("redis: EVAL, FUNCTION and the rest of Lua scripting are refused with NOPERM", async () => {
  // Lua is outside "Redis commands only", and its sandbox has had real escapes.
  for (const cmd of [["EVAL", "return 1", "0"], ["EVAL_RO", "return 1", "0"], ["EVALSHA", "e0e1f9fabfc9d4800c877a703b823ac0578ff8db", "0"], ["EVALSHA_RO", "e0e1f9fabfc9d4800c877a703b823ac0578ff8db", "0"], ["SCRIPT", "LOAD", "return 1"], ["FUNCTION", "LIST"], ["FUNCTION", "LOAD", "#!lua name=x\nredis.register_function('x', function() return 1 end)"], ["FCALL", "x", "0"], ["FCALL_RO", "x", "0"]]) {
    assert.match(await redis(...cmd), /^NOPERM\b/, cmd.join(" "));
  }
});

test("redis: SCAN, GET and SET work", async () => {
  const key = `a10:probe:${process.pid}`;
  try {
    assert.equal(await redis("SET", key, "hello"), "OK");
    assert.equal(await redis("GET", key), "hello");
    assert.match(await redis("SCAN", "0", "MATCH", "a10:probe:*", "COUNT", "1000"), new RegExp(`^${key}$`, "m"));
  } finally {
    await redis("DEL", key);
  }
});
