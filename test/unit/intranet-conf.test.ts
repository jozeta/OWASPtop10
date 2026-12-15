// A05 exposed-git's mode files are Apache configuration, which the intranet loads at start (R21): only that
// variant's folder is included, and each mode's file names only its own base.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { diffModes } from "../../presenter/src/diff.ts";
import { FORGE_VARIANTS } from "../../targets/forge/src/variants/index.ts";

const VARIANTS = new URL("../../targets/intranet/src/variants/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, VARIANTS), "utf8");

test("zz-nordvik.conf includes exactly one variant folder's .conf files, exposed-git's", () => {
  const conf = readFileSync(new URL("../../targets/intranet/zz-nordvik.conf", import.meta.url), "utf8");
  const includes = [...conf.matchAll(/^\s*Include(?:Optional)?\s+(\S+)/gim)].map((m) => m[1]);
  assert.deepEqual(includes, ["/var/www/src/variants/exposed-git/*.conf"]);
});

test("no other variant folder holds a .conf", () => {
  const holders = readdirSync(VARIANTS, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(".conf"))
    .map((e) => `${e.parentPath.slice(VARIANTS.pathname.length)}/${e.name}`.replace(/^\/+/, ""))
    .sort();
  assert.deepEqual(holders, ["exposed-git/fixed.conf", "exposed-git/naive.conf", "exposed-git/vulnerable.conf"]);
});

test("each exposed-git mode's conf names only its own base and folder, and sends its 404s to the handbook's own page", () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const conf = read(`exposed-git/${mode}.conf`);
    const bases = [...conf.matchAll(/\/v\/exposed-git\/(\w+)/g)].map((m) => m[1]);
    assert.ok(bases.length >= 2, mode);
    assert.deepEqual([...new Set(bases)], [mode], `${mode}.conf names only /v/exposed-git/${mode}`);
    const folders = [...conf.matchAll(/\/var\/www\/handbook\/(\w+)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(folders)], [mode], `${mode}.conf serves only its own copy`);
    assert.match(conf, new RegExp(`<Location "/v/exposed-git/${mode}/">\\n {4}ErrorDocument 404 /v/exposed-git/${mode}/not-found\\.php\\n</Location>`), mode);
    assert.equal(conf.startsWith("# VULNERABLE ON PURPOSE: A05 exposed-git\n"), mode !== "fixed", `${mode}: the marker`);
  }
});

// ---- A06 shellshock-cgi: the NAS status script, a Bash CGI run by mod_cgi (R4, R6) ----------------------------------

const INTRANET = new URL("../../targets/intranet/", import.meta.url);
const intranet = (path: string) => readFileSync(new URL(path, INTRANET), "utf8");
const CGI_MODES = ["vulnerable", "naive", "fixed"] as const;
const SHEBANGS = { vulnerable: "#!/opt/bash-4.3.0/bin/bash", naive: "#!/opt/bash-4.3.26/bin/bash", fixed: "#!/bin/bash" } as const;

test("zz-nordvik.conf maps exactly the three status scripts, and grants only them", () => {
  const conf = intranet("zz-nordvik.conf");
  const aliases = [...conf.matchAll(/^\s*(ScriptAlias\w*)\s+(.+)$/gim)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(aliases, ['ScriptAliasMatch "^/v/shellshock-cgi/(vulnerable|naive|fixed)/cgi-bin/status\\.cgi$" "/var/www/src/variants/shellshock-cgi/$1.cgi"']);
  assert.match(
    conf,
    /^<Directory \/var\/www\/src\/variants\/shellshock-cgi>\n(?: {4}#.*\n)* {4}CGIScriptTimeout 10\n(?: {4}#.*\n)* {4}<FilesMatch "\^\(vulnerable\|naive\|fixed\)\\\.cgi\$">\n {8}Require all granted\n {4}<\/FilesMatch>\n<\/Directory>$/m,
  );
  assert.equal([...conf.matchAll(/Require all granted/g)].length, 1, "the only grant is the three scripts'");
  assert.doesNotMatch(conf, /ExecCGI|AddHandler|SetHandler|cgi-script/i, "no other way to run a script");
});

test("the Dockerfile enables mod_cgi without Debian's /cgi-bin/ alias, and copies the two old Bash builds read-only", () => {
  const docker = intranet("Dockerfile");
  assert.match(docker, /a2enmod headers rewrite cgi\b/);
  assert.match(docker, /a2disconf serve-cgi-bin\b/);
  assert.match(docker, /sha256sum -c --strict SHA256SUMS/);
  for (const v of ["4.3.0", "4.3.26"]) {
    const at = v.replace(/\./g, "\\.");
    assert.match(docker, new RegExp(`^COPY --from=bash /opt/bash-${at} /opt/bash-${at}$`, "m"), v);
  }
  assert.match(docker, /^RUN chmod -R 0555 \/opt\/bash-4\.3\.0 \/opt\/bash-4\.3\.26 \/var\/www\/src\/variants\/shellshock-cgi\/\*\.cgi$/m);
  // The two builds come from the hash-checked source only: the tarball and patches 001 to 026.
  const sums = intranet("bash/SHA256SUMS");
  const files = [...sums.matchAll(/^[0-9a-f]{64} {2}(\S+)$/gm)].map((m) => m[1]);
  assert.deepEqual(files, ["bash-4.3.tar.gz", ...Array.from({ length: 26 }, (_, i) => `bash43-${String(i + 1).padStart(3, "0")}`)]);
});

test("the HR share's backups are sparse files made at start on the /tmp tmpfs, never image bytes", () => {
  const docker = intranet("Dockerfile");
  assert.match(docker, /^RUN ln -s \/tmp\/fjordstore\/shares \/var\/www\/data\/fjordstore\/shares$/m);
  assert.match(docker, /^COPY targets\/intranet\/entrypoint\.sh \/usr\/local\/bin\/nordvik-entrypoint$/m);
  assert.match(docker, /^ENTRYPOINT \["\/usr\/local\/bin\/nordvik-entrypoint"\]\nCMD \["apache2-foreground"\]$/m);
  const start = intranet("entrypoint.sh");
  assert.match(start, /^exec docker-php-entrypoint "\$@"$/m);
  for (const file of ["payroll-2021-11.zip", "payroll-2021-12.zip", "staff-contracts-2021.zip"]) assert.match(start, new RegExp(`truncate -s \\d{8} "\\$hr/${file.replace(/\./g, "\\.")}"`), file);
  assert.equal(readdirSync(new URL("data/fjordstore/", INTRANET)).includes("shares"), false, "no share in the repository or the image");
});

test("no file in the intranet's src or www but the two old modes' CGIs names /opt/bash- (R6, F1)", () => {
  const namers = (["src", "www"] as const)
    .flatMap((dir) =>
      readdirSync(new URL(`${dir}/`, INTRANET), { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile())
        .map((e) => `${e.parentPath}/${e.name}`),
    )
    .filter((path) => readFileSync(path).includes("/opt/bash-"))
    .map((path) => path.slice(INTRANET.pathname.length))
    .sort();
  assert.deepEqual(namers, ["src/variants/shellshock-cgi/naive.cgi", "src/variants/shellshock-cgi/vulnerable.cgi"]);
});

test("each status script has its shebang on line 1 and, in vulnerable and naive, the marker on line 2; the rest is the same", async () => {
  const rests = CGI_MODES.map((mode) => {
    const text = read(`shellshock-cgi/${mode}.cgi`);
    assert.equal(text.includes("\r"), false, `${mode}: LF only`);
    const lines = text.split("\n");
    assert.equal(lines[0], SHEBANGS[mode], `${mode}: the shebang`);
    const marked = lines[1]!.startsWith("# VULNERABLE ON PURPOSE: A06 shellshock-cgi: ");
    assert.equal(marked, mode !== "fixed", `${mode}: the marker`);
    // Everything after the shebang and the marker, the header comment included, is the same in every mode.
    return lines.slice(marked ? 2 : 1).join("\n");
  });
  assert.equal(new Set(rests).size, 1, "the mode files differ only in their shebang and marker line");
  // So the Fix diff is exactly those lines: the shebang changes and the marker goes.
  const changed = (await diffModes(fileURLToPath(new URL("shellshock-cgi/", VARIANTS)), "vulnerable", "fixed")).filter((l) => l.type !== "same");
  assert.deepEqual(
    changed.map((l) => `${l.type} ${l.text}`).sort(),
    [`add ${SHEBANGS.fixed}`, `del ${SHEBANGS.vulnerable}`, `del ${read("shellshock-cgi/vulnerable.cgi").split("\n")[1]}`].sort(),
  );
  const body = rests[0]!
    .split("\n")
    .filter((l) => !l.startsWith("#"))
    .join("\n");
  assert.ok(body.includes('echo "Shell: GNU bash ${BASH_VERSION%%(*}"'), "the line the lesson quotes");
  assert.ok(body.includes("read -r up _ < /proc/uptime"));
  assert.ok(body.includes("cat /var/www/data/fjordstore/volumes.txt"));
  // It reads no request input: no CGI variable, no argument, no stdin but the uptime file.
  assert.doesNotMatch(body, /QUERY_STRING|HTTP_|REQUEST_|CONTENT_|PATH_INFO|\$[@*1-9]/);
  assert.deepEqual([...body.matchAll(/\bread\b.*/g)].map((m) => m[0]), ["read -r up _ < /proc/uptime"]);
  assert.match(readFileSync(new URL("../../.gitattributes", import.meta.url), "utf8"), /^\*\.cgi text eol=lf$/m);
});

test("the PHP registry sends every shellshock-cgi mode to the NAS console, nas.php", () => {
  const registry = intranet("src/variants.php");
  const entry = CGI_MODES.map((mode) => `        '${mode}' => __DIR__ . '/variants/shellshock-cgi/nas.php',\n`).join("");
  assert.ok(registry.includes(`    'shellshock-cgi' => [\n${entry}    ],\n`), registry);
});

// The CI/CD lab (Task 3, P-F2, P-F13): the IT pages over Nordvik Git are one safe front for every CI/CD lesson's mode,
// and the Service status page's own CSP is its only one. The lessons are the forge's own list (final review Minor 4):
// a new CI/CD lesson the registry doesn't send to the forge pages fails here.
const CICD_PAGES = Object.keys(FORGE_VARIANTS);

test("the PHP registry sends every CI/CD lesson's mode (and the selftest's) to the forge pages' front, forge/routes.php", () => {
  const registry = intranet("src/variants.php");
  for (const id of CICD_PAGES) {
    const entry = CGI_MODES.map((mode) => `        '${mode}' => __DIR__ . '/forge/routes.php',\n`).join("");
    assert.ok(registry.includes(`    '${id}' => [\n${entry}    ],\n`), id);
  }
});

test("Apache leaves its frame-ancestors header off a page that sends its own (Service status), whatever the request's method, query or spelling", () => {
  assert.deepEqual(CICD_PAGES, ["forge-selftest", "poisoned-pipeline", "release-tag-bypass", "stale-contractor-token", "history-rewrite-unlogged"]);
  const conf = intranet("zz-nordvik.conf");
  const lines = conf.split("\n").filter((l) => /^\s*Header\b.*Content-Security-Policy/i.test(l));
  // The condition is the page's own answer, not the request line: a HEAD, a query string or an encoded path that
  // reaches the page reaches it with the same headers (code review nit 8), and no lesson id is listed by hand.
  assert.deepEqual(lines, ['Header always set Content-Security-Policy "frame-ancestors ${PRESENTER_ORIGIN}" env=!NORDVIK_OWN_CSP']);
  const index = intranet("www/index.php");
  assert.match(index, /if \(str_contains\(\$response->headers\['Content-Security-Policy'\] \?\? '', 'frame-ancestors '\)\) \{\n {4}apache_setenv\('NORDVIK_OWN_CSP', '1'\);\n\}/);
  assert.equal([...index.matchAll(/NORDVIK_OWN_CSP/g)].length, 1);
  // Only the Service status page sends a policy of its own.
  const own = readdirSync(new URL("src/", INTRANET), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".php") && readFileSync(join(e.parentPath, e.name), "utf8").includes("'Content-Security-Policy' =>"))
    .map((e) => e.name);
  assert.deepEqual(own, ["status.php"]);
  const status = intranet("src/forge/status.php");
  assert.match(status, /default-src 'none'; script-src 'nonce-" \. \$nonce \. "'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors " \. nordvik_presenter_origin\(\)/);
});

test("the forge pages never write markup out of band: no echo or print, nothing serialised from the parsed release", () => {
  for (const file of ["client.php", "code.php", "pipelines.php", "audit.php", "status.php", "routes.php"]) {
    const src = intranet(`src/forge/${file}`);
    assert.doesNotMatch(src, /\becho\b|\bprint\b|printf\(|saveHTML|saveXML|innerHTML|->C14N/, file);
  }
});
