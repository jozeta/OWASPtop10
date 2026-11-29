// The guided stage types a link into the Victim pane's address bar before it opens it: a visual only
// (the navigation is still Open in Victim's). splitAddress cuts a URL into what is shown at once (the
// origin) and what is typed (path, query, hash); typeAddress types it into the bar with textContent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { splitAddress, typeAddress } from "../../presenter/client/address-typing.ts";

test("splitAddress: the origin, then the path, query and hash", () => {
  assert.deepEqual(splitAddress("http://127.0.0.1:8083/v/path-traversal/vulnerable/hr/policies?doc=a"), {
    origin: "http://127.0.0.1:8083",
    rest: "/v/path-traversal/vulnerable/hr/policies?doc=a",
  });
  assert.deepEqual(splitAddress("http://127.0.0.1:8091/"), { origin: "http://127.0.0.1:8091", rest: "/" });
  assert.deepEqual(splitAddress("http://127.0.0.1:8082/v/x/vulnerable/login?next=%2F#top"), { origin: "http://127.0.0.1:8082", rest: "/v/x/vulnerable/login?next=%2F#top" });
});

test("splitAddress: null for anything but an http(s) URL", () => {
  for (const bad of ["javascript:alert(1)", "not a url", "", "data:text/html,hi", "file:///etc/passwd", "/relative/path"]) {
    assert.equal(splitAddress(bad), null, bad);
  }
});

/** A bar and its row, as the presenter renders them, with only what typeAddress uses. */
function fakeDom(text: string) {
  const classes = new Set<string>();
  const bar = { textContent: text };
  const row = { classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) } };
  const doc = { querySelector: (sel: string) => (sel === "[data-victim-address]" ? bar : sel === ".victim-address" ? row : null) };
  (globalThis as { document?: unknown }).document = doc;
  return { bar, classes };
}

test("typeAddress types one code point per delay after the origin, with a caret while it types", async () => {
  const { bar, classes } = fakeDom("http://127.0.0.1:8083/v/path-traversal/vulnerable/hr/policies");
  const seen: string[] = [];
  const watch = setInterval(() => seen.push(`${bar.textContent}|${classes.has("is-typing")}`), 1);
  const ok = await typeAddress({ origin: "http://127.0.0.1:8083", rest: "/a\u{1F600}b", delays: [15, 15, 15, 15], beforeEnterMs: 15, signal: new AbortController().signal });
  clearInterval(watch);
  assert.equal(ok, true);
  assert.equal(bar.textContent, "http://127.0.0.1:8083/a\u{1F600}b");
  assert.equal(classes.has("is-typing"), false, "the caret goes when it is done");
  for (const prefix of ["http://127.0.0.1:8083", "http://127.0.0.1:8083/", "http://127.0.0.1:8083/a", "http://127.0.0.1:8083/a\u{1F600}"]) {
    assert.ok(seen.includes(`${prefix}|true`), `saw ${prefix} while typing: ${JSON.stringify([...new Set(seen)])}`);
  }
  // Never half a code point.
  assert.ok(seen.every((s) => !/[\uD800-\uDBFF]\|/.test(s)));
});

test("typeAddress on abort puts back the address it found and returns false", async () => {
  const before = "http://127.0.0.1:8083/v/path-traversal/vulnerable/hr/policies";
  const { bar, classes } = fakeDom(before);
  const stop = new AbortController();
  const run = typeAddress({ origin: "http://127.0.0.1:8083", rest: "/abcdef", delays: [20, 20, 20, 20, 20, 20, 20], beforeEnterMs: 20, signal: stop.signal });
  await new Promise((r) => setTimeout(r, 50));
  assert.notEqual(bar.textContent, before);
  stop.abort();
  assert.equal(await run, false);
  assert.equal(bar.textContent, before);
  assert.equal(classes.has("is-typing"), false);
  // Already aborted: nothing changes.
  const again = await typeAddress({ origin: "http://x", rest: "/y", delays: [0, 0], beforeEnterMs: 0, signal: stop.signal });
  assert.equal(again, false);
  assert.equal(bar.textContent, before);
});

test("typeAddress with all-zero delays shows the whole address at once", async () => {
  const { bar } = fakeDom("old");
  assert.equal(await typeAddress({ origin: "http://127.0.0.1:8091", rest: "/csrf/x/vulnerable", delays: Array<number>(18).fill(0), beforeEnterMs: 0, signal: new AbortController().signal }), true);
  assert.equal(bar.textContent, "http://127.0.0.1:8091/csrf/x/vulnerable");
});
