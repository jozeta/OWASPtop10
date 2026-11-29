import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Safari offers "Enable Password AutoFill" (and a key button) over a sign-in it recognises as a login. Apple
// says Safari ignores autocomplete="off", so the opt-outs alone never stop it. What Safari keys on, measured in
// Safari on macOS (recorded in .claude-standards):
//   1. a text field with `-webkit-text-security` is a password field to it, so the field before it becomes
//      a username, whatever the label or the name;
//   2. a field labelled "Username" (or named `username`) is offered it on its own, with or without a password
//      beside it (the owner still saw the popup on the shop's Username field after the font fix).
// A password is therefore drawn as dots by a font, and the sign-in name field says "Customer name" (the intranet's
// is "Staff ID", Fjordpost's "Address": measured, neither triggers). These tests pin all of it.

const root = new URL("../../", import.meta.url);
const text = (path: string) => readFileSync(new URL(path, root), "utf8");
const bytes = (path: string) => readFileSync(new URL(path, root));

const STYLESHEETS = ["targets/portal/src/public/nordvik.css", "targets/shop/src/public/nordvik.css", "targets/intranet/www/nordvik.css", "mail/src/public/mail.css"];
const FONT_COPIES = [
  "targets/portal/src/public/nordvik-dots.woff",
  "targets/shop/src/public/nordvik-dots.woff",
  "targets/intranet/www/static/nordvik-dots.woff",
  "mail/src/public/nordvik-dots.woff",
];

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Every source file of the targets, Fjordpost Mail and the attacker's pages that can draw a form. */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(new URL(dir, root))) {
    if (name === "node_modules" || name === "test") continue;
    const path = join(dir, name);
    if (statSync(new URL(path, root)).isDirectory()) sources(path, out);
    else if (/\.(ts|php|html|css)$/.test(name)) out.push(path);
  }
  return out;
}
const ALL = ["targets/portal/src", "targets/shop/src", "targets/intranet/src", "targets/intranet/www", "mail/src", "attacker/pages"].flatMap((d) => sources(d));

test("the masking font is the same file next to every stylesheet", () => {
  const original = bytes("vendor/fonts/nordvik-dots.woff");
  assert.ok(original.length > 100 && original.length < 4096, "a tiny font");
  assert.equal(original.subarray(0, 4).toString("latin1"), "wOFF");
  for (const copy of FONT_COPIES) assert.ok(bytes(copy).equals(original), `${copy} is the vendored font`);
});

test("the look-alike sign-in carries the same font as a data URI", () => {
  const css = text("attacker/pages/masked.css");
  const data = /url\(data:font\/woff;base64,([A-Za-z0-9+/=]+)\)/.exec(css)?.[1];
  assert.ok(data, "an inline font");
  assert.ok(Buffer.from(data, "base64").equals(bytes("vendor/fonts/nordvik-dots.woff")));
  assert.match(css, /\.masked \{ font-family: "Nordvik Dots Local", monospace; \}/);
  assert.match(text("attacker/pages/phish-portal.html"), /<link rel="stylesheet" href="\/pages\/masked\.css">/);
  assert.match(text("attacker/collector.py"), /"masked\.css": "text\/css; charset=utf-8"/);
  assert.match(text("attacker/collector.py"), /style-src 'self' \{p\}; font-src data:;/, "the page CSP allows only data: fonts");
});

test("Fjordpost Mail's policy allows its own font and nothing else new", () => {
  assert.match(text("mail/src/server.ts"), /default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; form-action 'self'/);
});

test("every stylesheet draws .masked with the font, never with -webkit-text-security", () => {
  for (const sheet of STYLESHEETS) {
    const css = stripComments(text(sheet));
    assert.doesNotMatch(css, /text-security/, `${sheet} must not use -webkit-text-security`);
    assert.match(css, /\.masked \{ font-family: "Nordvik Dots", monospace; \}/, sheet);
    assert.match(css, /@font-face \{ font-family: "Nordvik Dots"; src: url\((static\/)?nordvik-dots\.woff\) format\("woff"\)/, sheet);
  }
  for (const file of ALL.filter((f) => f.endsWith(".css") || f.endsWith(".html") || f.endsWith(".ts") || f.endsWith(".php"))) {
    assert.doesNotMatch(stripComments(text(file)).replace(/\/\/.*$/gm, ""), /-webkit-text-security\s*:/, `${file} sets -webkit-text-security`);
  }
});

const QUIET_ATTRIBUTES = ['autocomplete="off"', 'autocapitalize="none"', 'spellcheck="false"', "data-1p-ignore", "data-bwignore", 'data-lpignore="true"', 'data-form-type="other"'];

test("the shared QUIET attributes are the same string in the portal, the shop, the intranet and Fjordpost Mail", () => {
  const quiet = (file: string, re: RegExp) => re.exec(text(file))?.[1];
  const portal = quiet("targets/portal/src/views.ts", /QUIET = new Safe\('([^']+)'\)/);
  const forms = [
    portal,
    quiet("targets/shop/src/views.ts", /QUIET = new Safe\('([^']+)'\)/),
    quiet("targets/intranet/src/quiet.php", /NORDVIK_QUIET = '([^']+)'/),
    quiet("mail/src/views.ts", /QUIET = new Safe\('([^']+)'\)/),
  ];
  for (const q of forms) {
    assert.ok(q, "a QUIET string");
    for (const attr of QUIET_ATTRIBUTES) assert.ok(q.includes(attr), `${q} has ${attr}`);
  }
  assert.equal(new Set(forms).size, 1, "one attribute string everywhere");
});

test("every masked input is a text input carrying the QUIET attributes (never type=password)", () => {
  let masked = 0;
  for (const file of ALL.filter((f) => !f.endsWith(".css"))) {
    const lines = text(file).split("\n");
    lines.forEach((line, i) => {
      assert.doesNotMatch(line, /type="password"/, `${file}:${i + 1} is a type=password input`);
      if (!/<input\b[^>]*class="masked"/.test(line)) return;
      masked += 1;
      const input = /<input\b[^>]*class="masked"[^>]*>/.exec(line)![0];
      assert.match(input, /type="text"/, `${file}:${i + 1}`);
      const quiet = /\$\{QUIET\}|' \. NORDVIK_QUIET \. '/.test(input) || QUIET_ATTRIBUTES.every((a) => input.includes(a));
      assert.ok(quiet, `${file}:${i + 1} lacks the QUIET attributes: ${input}`);
    });
  }
  assert.ok(masked >= 12, `found ${masked} masked inputs`);
});

test("no sign-in or password form has a field labelled or named Username (Safari offers AutoFill on that alone, even beside a font mask)", () => {
  // The one exception: the portal's Sharing page names its field `username`, which Safari also keys on. It is not
  // a sign-in, and its name is part of the A01 lesson (test/stack/a01-csrf-token-unchecked.test.ts), so it stays.
  const KNOWN = new Set(["targets/portal/src/variants/csrf-token-unchecked/sharing.ts"]);
  let names = 0;
  for (const file of ALL.filter((f) => /\.(ts|php|html)$/.test(f) && !KNOWN.has(f))) {
    text(file)
      .split("\n")
      .forEach((line, i) => {
        assert.doesNotMatch(line, /<label>[^<]*user\s?name[^<]*<input/i, `${file}:${i + 1} labels a field with the word username`);
        if (!/type="hidden"/.test(line)) assert.doesNotMatch(line, /<input\b[^>]*\b(name|placeholder|aria-label)="[^"$]*user(name)?\b[^"]*"/i, `${file}:${i + 1} names or hints a field user`);
        if (/<label>Customer name\s*<input\b/.test(line)) names += 1;
      });
  }
  assert.ok(names >= 6, `found ${names} "Customer name" fields`);
});

test("the sign-in forms keep their real labels, field names and QUIET inputs", () => {
  const portal = text("targets/portal/src/views.ts");
  assert.match(portal, /<label>Customer name<input name="\$\{FIELD_USER\}" \$\{QUIET\} required><\/label>\n<label>Password<input name="\$\{FIELD_SECRET\}" type="text" class="masked" \$\{QUIET\} required><\/label>/);
  assert.match(text("targets/shop/src/views.ts"), /<label>Customer name<input name="\$\{FIELD_USER\}" \$\{QUIET\} required><\/label>\n<label>Password<input name="\$\{FIELD_SECRET\}" type="text" class="masked" \$\{QUIET\} required>/);
  assert.match(text("targets/portal/src/a02/views.ts"), /<label>Customer name<input id="login-user" name="\$\{FIELD_USER\}" \$\{QUIET\} required>/);
  const sso = text("targets/intranet/src/sso.php");
  assert.match(sso, /<label>Staff ID <input name="staff" type="text" required maxlength="64" ' \. NORDVIK_QUIET \. '><\/label>/);
  assert.match(sso, /<label>Password <input name="secret" type="text" class="masked" required maxlength="128" ' \. NORDVIK_QUIET \. '>/);
  assert.match(text("mail/src/views.ts"), /<label>Password<input name="secret" type="text" class="masked" \$\{QUIET\} required>/);
  // The reset page that asks for a name alone says "Customer name": the word Username on its own triggers Safari.
  assert.match(text("targets/portal/src/variants/predictable-reset-token/reset-link.ts"), /<label>Customer name<input name="\$\{FIELD_USER\}" \$\{QUIET\} required><\/label>/);
});
