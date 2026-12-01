// A fresh guided presentation starts with a clean terminal: every lesson shares the attacker's one tmux
// pane, so opening the stage POSTs { clear: true } to /api/terminal/send (exact Origin), and keys.py empties
// the prompt line, the screen and the history, but only while the login shell is in front: a running command
// is never interrupted (409 "still running").
import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, compose } from "./helpers.ts";

const clear = (origin?: string) =>
  fetch(`${ORIGINS.presenter}/api/terminal/send`, {
    method: "POST",
    headers: { ...(origin !== undefined ? { origin } : {}), "content-type": "application/json" },
    body: JSON.stringify({ clear: true }),
    signal: AbortSignal.timeout(10_000),
  });

/** The pane's text through the presenter's own route (as the stage's still reads it). */
async function screen(): Promise<string> {
  const r = await fetch(`${ORIGINS.presenter}/api/terminal/screen`, { headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" }, signal: AbortSignal.timeout(10_000) });
  assert.equal(r.status, 200);
  return ((await r.json()) as { text: string }).text;
}

const tmux = (...args: string[]) => compose("exec", "-T", "attacker", "tmux", ...args);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run(command: string): Promise<void> {
  await tmux("send-keys", "-t", "=attack:", "C-e", "C-u");
  await tmux("send-keys", "-t", "=attack:", "-l", "--", command);
  await tmux("send-keys", "-t", "=attack:", "Enter");
}

test("clear empties the pane: an earlier command's output and the prompt's leftover text are gone", { timeout: 30_000 }, async () => {
  const marker = `CLEAR-ME-${Date.now()}`;
  await run(`echo ${marker}-OUT`);
  await wait(600);
  await tmux("send-keys", "-t", "=attack:", "-l", "--", `echo ${marker}-LEFTOVER`);
  await wait(300);
  assert.match(await screen(), new RegExp(`${marker}-OUT`), "the output is on the screen before the clear");
  const r = await clear(ORIGINS.presenter);
  assert.equal(r.status, 204, await r.text());
  await wait(300);
  const after = await screen();
  assert.doesNotMatch(after, new RegExp(marker), `nothing of the earlier command is left:\n${after}`);
  const history = (await tmux("capture-pane", "-p", "-S", "-", "-t", "=attack:")).stdout;
  assert.doesNotMatch(history, new RegExp(marker), "nor in the pane's history");
  assert.match(after, /\$\s*$/m, "the prompt is drawn again");
});

test("clear needs the presenter's exact Origin", async () => {
  assert.equal((await clear()).status, 403);
  assert.equal((await clear(ORIGINS.collector)).status, 403);
});

test("clear with a command still running answers 409 and leaves the command running", { timeout: 60_000 }, async () => {
  const marker = `KEEP-ME-${Date.now()}`;
  await run(`echo ${marker}; sleep 30`);
  await wait(800);
  try {
    const r = await clear(ORIGINS.presenter);
    assert.equal(r.status, 409);
    assert.match(((await r.json()) as { error: string }).error, /still running/);
    await wait(300);
    assert.match(await screen(), new RegExp(marker), "the screen is left as it was");
    assert.equal((await tmux("display-message", "-p", "-t", "=attack:", "#{pane_current_command}")).stdout.trim(), "sleep", "the command keeps running");
  } finally {
    await tmux("send-keys", "-t", "=attack:", "C-c");
    await wait(500);
    await clear(ORIGINS.presenter);
  }
});
