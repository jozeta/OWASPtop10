// Unit tests for the pre-merge review fixes in the server-rendered pages and the pure client helpers:
// the Victim frame's sandbox (S2), the terminal's focus controls (A2), the shortcut switch (A4), the
// trace log (A5), step titles (A6), command names (A7), landmarks and headings (A9, A10),
// aria-keyshortcuts (A11), the Reset disclosure (A12), owasp.org link names (A13), the announce
// region (A14) and the diff's name (A15).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicApp } from "../../presenter/src/app.ts";
import type { Deps } from "../../presenter/src/app.ts";
import { renderMarkdown } from "../../presenter/src/content/render.ts";
import { shouldHandleShortcut } from "../../presenter/client/shortcuts.ts";
import type { KeyLike } from "../../presenter/client/shortcuts.ts";
import { SHORTCUTS_KEY, readShortcutsOn, writeShortcutsOn } from "../../presenter/client/shortcut-setting.ts";
import { FIXTURE_LABS, listen, makeDeps } from "../helpers/presenter.ts";
import type { Running } from "../helpers/presenter.ts";

let targets: string;
let deps: Deps;
let srv: Running;

before(async () => {
  targets = await mkdtemp(join(tmpdir(), "targets-"));
  const dir = join(targets, "shop/src/variants/sqli-auth-bypass");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "vulnerable.ts"), "const q = 'a' + <input>;\n");
  await writeFile(join(dir, "fixed.ts"), "const q = '?';\n");
  deps = await makeDeps({ targetsDir: targets });
  srv = await listen(createPublicApp(deps));
});

after(async () => {
  await srv.close();
  await rm(targets, { recursive: true, force: true });
});

const page = async (path: string) => (await fetch(srv.base + path)).text();
const tag = (body: string, re: RegExp) => {
  const m = re.exec(body);
  assert.ok(m, `no match for ${re}`);
  return m[0];
};

test("S2: the Victim frame is sandboxed without top navigation", async () => {
  const frame = tag(await page("/v/sqli-auth-bypass?step=2"), /<iframe data-victim[^>]*>/);
  const tokens = / sandbox="([^"]*)"/.exec(frame)?.[1]?.split(" ").sort();
  assert.deepEqual(tokens, ["allow-forms", "allow-popups", "allow-same-origin", "allow-scripts"]);
});

test("A2: the terminal frame is out of the tab order, with a Go to the terminal button and an exit hint", async () => {
  const body = await page("/v/sqli-auth-bypass?step=2");
  assert.match(tag(body, /<iframe data-terminal[^>]*>/), / tabindex="-1"/);
  const button = tag(body, /<button[^>]*data-terminal-focus[^>]*>[^<]*<\/button>/);
  assert.match(button, />Go to the terminal</);
  assert.match(button, /aria-describedby="terminal-exit"/);
  assert.match(body, /<p class="terminal-hint" id="terminal-exit">To leave the terminal: click outside it, or press F6 \(⌘L on a Mac\), then Tab\.<\/p>/);
});

test("A2: without a running attacker box there is no terminal button", async () => {
  const down = await listen(createPublicApp({ ...deps, health: async () => ({ shop: true, attacker: false }) }));
  try {
    const body = await (await fetch(`${down.base}/v/sqli-auth-bypass?step=2`)).text();
    assert.doesNotMatch(body, /data-terminal-focus/);
  } finally {
    await down.close();
  }
});

const key = (k: string, target: KeyLike["target"] = { tagName: "BODY" }): KeyLike => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, target });

test("A4: with single-key shortcuts off, letters and digits are ignored but the arrows still work", () => {
  for (const k of ["r", "R", "p", "h", "c", "1", "2", "3"]) {
    assert.equal(shouldHandleShortcut(key(k), { singleKeys: false }), false, k);
    assert.equal(shouldHandleShortcut(key(k), { singleKeys: true }), true, k);
    assert.equal(shouldHandleShortcut(key(k)), true, `${k}: on by default`);
  }
  for (const k of ["ArrowLeft", "ArrowRight"]) assert.equal(shouldHandleShortcut(key(k), { singleKeys: false }), true, k);
  assert.equal(shouldHandleShortcut(key("ArrowLeft", { tagName: "INPUT" }), { singleKeys: false }), false, "still not in fields");
});

function fakeStorage(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}
const throwing = (): Storage =>
  new Proxy(fakeStorage(), {
    get() {
      throw new DOMException("blocked", "SecurityError");
    },
  });

test("A4: the shortcut setting is per viewer in localStorage, on by default, and survives blocked storage", () => {
  assert.equal(SHORTCUTS_KEY, "owasptop10.shortcuts");
  assert.equal(readShortcutsOn(fakeStorage()), true, "default on");
  assert.equal(readShortcutsOn(fakeStorage({ [SHORTCUTS_KEY]: "0" })), false);
  assert.equal(readShortcutsOn(fakeStorage({ [SHORTCUTS_KEY]: "1" })), true);
  assert.equal(readShortcutsOn(fakeStorage({ [SHORTCUTS_KEY]: "nonsense" })), true);
  const s = fakeStorage();
  writeShortcutsOn(s, false);
  assert.equal(s.getItem(SHORTCUTS_KEY), "0");
  writeShortcutsOn(s, true);
  assert.equal(s.getItem(SHORTCUTS_KEY), "1");
  assert.equal(readShortcutsOn(throwing()), true, "blocked storage: on");
  assert.doesNotThrow(() => writeShortcutsOn(throwing(), false));
  assert.equal(readShortcutsOn(null), true, "no storage at all: on");
  assert.doesNotThrow(() => writeShortcutsOn(null, false));
});

test("A4: the shortcut switch is on the lesson page next to the legend, and on About", async () => {
  for (const path of ["/v/sqli-auth-bypass?step=2", "/v/sqli-auth-bypass?step=1", "/about"]) {
    const body = await page(path);
    const button = tag(body, /<button[^>]*data-shortcuts-toggle[^>]*>[\s\S]*?<\/button>/);
    assert.match(button, /type="button"/, path);
    assert.match(button, /aria-pressed="true"/, path);
    assert.match(button, /Single-key shortcuts/, path);
  }
  assert.match(await page("/v/sqli-auth-bypass?step=2"), /<a href="\/about#shortcuts">All shortcuts<\/a>/);
  assert.match(await page("/about"), /<h2 id="shortcuts">Keyboard shortcuts<\/h2>/);
});

test("A5: the trace list is a focusable, named log", async () => {
  const ol = tag(await page("/v/sqli-auth-bypass?step=2"), /<ol class="trace-rows"[^>]*>/);
  assert.match(ol, / role="log"/);
  assert.match(ol, / tabindex="0"/);
  assert.match(ol, / aria-label="What the shop did"/);
  assert.doesNotMatch(ol, /aria-live="assertive"/);
});

test("A6: each step has its own page title", async () => {
  const names = ["What", "Demo", "Why", "Fix", "Recap"];
  for (const [i, name] of names.entries()) {
    const body = await page(`/v/sqli-auth-bypass?step=${i + 1}`);
    assert.match(body, new RegExp(`<title>${i + 1}\\. ${name} · Logging in without a password · The Broken Lab</title>`), name);
  }
});

test("A7: one command: Copy command, Send command to the attacker terminal, and a named figure", () => {
  const one = renderMarkdown("```attacker-terminal\nid\n```").__html;
  assert.match(one, /<figure class="cmd" data-where="attacker-terminal" aria-label="Command for the attacker terminal">/);
  assert.match(one, /<button type="button" data-copy aria-label="Copy command">Copy<\/button>/);
  assert.match(one, /<button type="button" data-send aria-label="Send command to the attacker terminal">Send<\/button>/);
});

test("A7: several commands: each name says which one and where it goes", () => {
  const html = renderMarkdown("```victim\na\n```\n\n```attacker-terminal\nb\n```\n\n```victim\nc\n```\n\n```text\nnot a command\n```").__html;
  const names = [...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, [
    "Command 1 of 3, for the victim",
    "Copy command 1 of 3, for the victim",
    "Command 2 of 3, for the attacker terminal",
    "Copy command 2 of 3, for the attacker terminal",
    "Send command 2 of 3 to the attacker terminal",
    "Command 3 of 3, for the victim",
    "Copy command 3 of 3, for the victim",
  ]);
  // Rendering again starts counting afresh.
  assert.match(renderMarkdown("```victim\na\n```").__html, /aria-label="Copy command"/);
});

test("A7: the not-running Copy button has a descriptive name", async () => {
  const down = await listen(createPublicApp({ ...deps, health: async () => ({ shop: false, attacker: false }) }));
  try {
    const body = await (await fetch(`${down.base}/v/sqli-auth-bypass?step=2`)).text();
    for (const service of ["shop", "attacker"]) {
      assert.match(body, new RegExp(`<figure class="cmd" data-where="host" aria-label="Command to start the [^"]+"><pre><code>docker compose up -d ${service}</code></pre><figcaption><button type="button" data-copy aria-label="Copy command">Copy</button>`), service);
    }
  } finally {
    await down.close();
  }
});

test("the page has no warning banner above the header, and the header keeps the top safe area", async () => {
  const body = await page("/");
  assert.doesNotMatch(body, /class="banner/);
  assert.match(body, /<body class="lg">\s*<a class="skip-link"[^>]*>[^<]*<\/a>\s*<header class="site-header">/);
  const css = await readFile(new URL("../../presenter/public/css/app.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /\.banner\b/);
  assert.match(css, /\.site-header \{[^}]*padding-top: max\(0\.5rem, env\(safe-area-inset-top\)\)/);
});

test("A10: Victim, Attacker and Trace are sibling regions with h2 headings", async () => {
  const body = await page("/v/sqli-auth-bypass?step=2");
  assert.doesNotMatch(body, /<aside/);
  const panel = tag(body, /<div class="victim-panel"[\s\S]*?<\/section>\s*<div class="panel-tools"><div class="reset">/);
  const regions = [...panel.matchAll(/<section class="([^"]+)"(?: data-theme="light")? aria-labelledby="([^"]+)">/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(regions, [["pane pane-victim", "victim-title"], ["pane pane-attacker", "attacker-title"], ["trace", "trace-title"]]);
  // The Victim pane is a light browser window in both themes, with the frame's address on top.
  assert.match(panel, /<section class="pane pane-victim" data-theme="light"/);
  assert.match(panel, /<\/h2>\s*<p class="victim-address"><span class="lg-sr-only">Address: <\/span><span class="address-url"><span class="address-text" data-victim-address>http:\/\/127\.0\.0\.1:\d+\/v\/sqli-auth-bypass\/vulnerable\/login<\/span><\/span><\/p>/);
  for (const id of ["victim-title", "attacker-title", "trace-title"]) assert.match(body, new RegExp(`<h2 class="[^"]+" id="${id}">`), id);
  // The only h3s are the guided stage's step titles, under its own h2.
  const stage = body.slice(body.indexOf('<div class="stage" id="guide"'), body.indexOf("data-guide-live"));
  assert.doesNotMatch(body.replace(stage, ""), /<h3/);
  assert.ok(stage.indexOf('<h2 class="stage-title" id="stage-title">') < stage.indexOf("<h3"));
});

test("A11: Reset, Projector and the mode switch expose their shortcuts", async () => {
  const body = await page("/v/sqli-auth-bypass?step=2");
  assert.match(tag(body, /<button[^>]*data-reset [^>]*>/), / aria-keyshortcuts="R"/);
  assert.match(tag(body, /<button[^>]*data-projector-toggle[^>]*>/), / aria-keyshortcuts="P"/);
  for (const [mode, k] of [["vulnerable", "1"], ["naive", "2"], ["fixed", "3"]]) {
    assert.match(tag(body, new RegExp(`<a data-mode="${mode}"[^>]*>`)), new RegExp(` aria-keyshortcuts="${k}"`), mode);
  }
  // The client drops these while single-key shortcuts are off, so each one names its key for it.
  assert.equal(body.match(/data-keyshortcuts="[RP123]"/g)?.length, 5);
});

test("A12: the Reset trigger is a disclosure for its confirmation", async () => {
  const body = await page("/v/sqli-auth-bypass?step=2");
  const button = tag(body, /<button[^>]*data-reset [^>]*>/);
  assert.doesNotMatch(button, /aria-haspopup/);
  assert.match(button, / aria-expanded="false"/);
  assert.match(button, / aria-controls="reset-confirm"/);
  assert.match(body, /<div class="reset-confirm" id="reset-confirm" data-reset-confirm role="alertdialog"/);
});

test("A13: each owasp.org link names its category", async () => {
  const home = await page("/");
  const labels = [...home.matchAll(/<a href="https:\/\/owasp\.org[^"]*"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]);
  // The fixture server renders the labs it has entries for (the 2021 lab); a 2025 card's name is its label (A01:2025).
  const CATEGORIES = FIXTURE_LABS.flatMap((l) => l.categories);
  assert.deepEqual(labels, CATEGORIES.filter((c) => c.id !== "A03").map((c) => `Read about it on owasp.org: ${c.id} ${c.name}`));
  assert.match(await page("/c/A03"), /<a class="owasp-link" href="[^"]+" rel="noopener noreferrer" aria-label="Read about it on owasp.org: A03 Injection">Read about it on owasp.org<\/a>/);
});

test("A14: every page renders an empty status region for announcements from the start", async () => {
  for (const path of ["/", "/about", "/v/sqli-auth-bypass?step=2", "/nope"]) {
    assert.match(await page(path), /<p class="lg-sr-only" role="status" data-announce><\/p>/, path);
  }
});

test("A15: the diff is a named group", async () => {
  const pre = tag(await page("/v/sqli-auth-bypass?step=4"), /<pre class="diff"[^>]*>/);
  assert.match(pre, / role="group"/);
  assert.match(pre, / aria-label="Vulnerable code compared with fixed code"/);
});
