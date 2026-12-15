import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, demoFences, getPage, getQuery, intranetExec, readTrace } from "./helpers.ts";

// cmdi-eval: Finance's Quick calculator runs `eval('return ' . $expr . ';')`. PHP code is not a
// shell command, but PHP can run one.

const page = (mode: string) => `${ORIGINS.intranet}/v/cmdi-eval/${mode}/finance/calculator`;
const calc = (mode: string, expr: string) => getQuery(page(mode), { expr });

const UID = "= uid=33(www-data) gid=33(www-data) groups=33(www-data)";
const NO_CALC = /That isn(&#039;|')t a calculation we can do\./;
const NO_FUNCTIONS = /Calculations can(&#039;|')t call functions\./;
const PLAIN = "shell_exec('id')";
// The naive blocklist matches `exec` between quotes too (`'` is a word boundary), so the name is
// split inside `exec`: neither half is a listed word.
const ASSEMBLED = "('shell_ex' . 'ec')('id')";

/** The text of the page's result line, or null when it has none. */
const result = (html: string): string | null => /<output class="output"[^>]*>([\s\S]*?)<\/output>/.exec(html)?.[1] ?? null;

test("every mode: the form, the three examples, and 1250 * 1.25 = 1562.5", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const form = await getQuery(page(mode), {});
    assert.equal(form.status, 200, mode);
    assert.match(form.text, /<h1>Quick calculator<\/h1>/, mode);
    assert.match(form.text, /<form[^>]* autocomplete="off"/, mode);
    assert.match(form.text, /<input name="expr"[^>]*data-1p-ignore/, mode);
    assert.match(form.text, /aria-current="page">Quick calculator</, mode);
    for (const chip of ["VAT 25 %", "Mileage 2.50 SEK/km", "Per diem"]) assert.ok(form.text.includes(chip), `${mode}: ${chip}`);
    assert.equal(result(form.text), null, mode);
    const r = await calc(mode, "1250 * 1.25");
    assert.equal(r.status, 200, mode);
    assert.equal(result(r.text), "= 1562.5", mode);
    assert.match(r.text, /value="1250 \* 1\.25"/, `${mode}: the expression stays in the field`);
    const other = await getPage(`${ORIGINS.intranet}/v/cmdi-eval/${mode}/it/network?expr=1`);
    assert.equal(other.status, 404, `${mode}: the mode mounts only the calculator`);
  }
});

test("vulnerable: shell_exec('id') runs id", async () => {
  const r = await calc("vulnerable", PLAIN);
  assert.equal(r.status, 200);
  assert.equal(result(r.text), UID);
  const files = await calc("vulnerable", "implode(' ', scandir('/var/www/src'))");
  assert.match(result(files.text) ?? "", /^= \. \.\. app\.php (?:\S+ )*layout\.php .*variants\.php$/, "the lesson's file listing, no shell needed");
});

test("the trace shows the evaluated code on vulnerable", async () => {
  await calc("vulnerable", PLAIN);
  const event = await readTrace("cmdi-eval", (e) => e["kind"] === "note" && e["mode"] === "vulnerable" && e["detail"] === "eval: return shell_exec('id');");
  assert.equal(event["service"], "intranet");
});

test("vulnerable: an expression that isn't PHP gets the error, not a crash", async () => {
  for (const expr of ["1/0", "1250 *", "(("]) {
    const r = await calc("vulnerable", expr);
    assert.equal(r.status, 400, expr);
    assert.match(r.text, NO_CALC, expr);
    assert.equal(result(r.text), null, expr);
  }
});

test("naive: the function names are refused, but an assembled name runs", async () => {
  for (const expr of [PLAIN, "system('id')", "`id`", "EXEC('id')"]) {
    const r = await calc("naive", expr);
    assert.equal(r.status, 400, expr);
    assert.match(r.text, NO_FUNCTIONS, expr);
    assert.equal(result(r.text), null, expr);
  }
  const r = await calc("naive", ASSEMBLED);
  assert.equal(r.status, 200);
  assert.equal(result(r.text), UID);
  await readTrace("cmdi-eval", (e) => e["kind"] === "note" && e["mode"] === "naive" && e["detail"] === `eval: return ${ASSEMBLED};`);
});

test("fixed: both payloads are refused and nothing runs", async () => {
  for (const expr of [PLAIN, ASSEMBLED, "phpinfo()", "1;id", "1\n"]) {
    const r = await calc("fixed", expr);
    assert.equal(r.status, 400, JSON.stringify(expr));
    assert.match(r.text, NO_CALC, JSON.stringify(expr));
    assert.equal(result(r.text), null, JSON.stringify(expr));
    assert.doesNotMatch(r.text, /uid=/);
  }
  const odd = await getPage(`${page("fixed")}?expr[]=1`);
  assert.equal(odd.status, 400, "a non-string expression is refused");
});

test("fixed: arithmetic still works", async () => {
  const cases: Array<[string, string | null]> = [
    ["(100 + 25) * 2", "= 250"],
    ["-3 * 2", "= -6"],
    ["200 * 25%", "= 50"],
    ["412 * 2.5", "= 1030"],
    ["0*-1", "= 0"],
    ["-0", "= 0"],
    ["1/0", null],
  ];
  for (const [expr, want] of cases) {
    const r = await calc("fixed", expr);
    if (want === null) {
      assert.equal(r.status, 400, expr);
      assert.match(r.text, NO_CALC, expr);
    } else {
      assert.equal(r.status, 200, expr);
      assert.equal(result(r.text), want, expr);
    }
  }
});

test("nordvik_arith: the parser's grammar", async () => {
  const cases: Record<string, number | null> = {
    "1 + 2 * 3": 7,
    "(1 + 2) * 3": 9,
    "10 - 4 - 3": 3,
    "100 / 10 / 2": 5,
    "--2": 2,
    "-(2 + 3)": -5,
    "50%": 0.5,
    "200 * 25%": 50,
    " 1.5 ": 1.5,
    "": null,
    "1 +": null,
    "(1": null,
    "1)": null,
    "2 ** 3": null,
    "1e3": null,
    "1/0": null,
    "abs(1)": null,
    "1.": null,
    "1 2": null,
    [`${"1+".repeat(100)}1`]: null,
    [`${"1+".repeat(99)}1`]: 100,
  };
  // The cases go into the PHP code as base64 JSON, so no quoting can go wrong.
  const exprs = Object.keys(cases);
  const r = await intranetExec(`require '/var/www/src/variants/cmdi-eval/arith.php';
$out = [];
foreach (json_decode(base64_decode('${Buffer.from(JSON.stringify(exprs)).toString("base64")}'), true) as $expr) {
  try { $out[] = nordvik_arith($expr); } catch (InvalidArgumentException) { $out[] = null; }
}
echo json_encode($out);`);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const got = JSON.parse(r.stdout) as Array<number | null>;
  exprs.forEach((expr, i) => assert.equal(got[i], cases[expr], JSON.stringify(expr)));
  const source = await intranetExec("echo file_get_contents('/var/www/src/variants/cmdi-eval/arith.php');");
  assert.doesNotMatch(source.stdout, /\beval\s*\(/, "the parser never evals");
});

test("the lesson's Demo is the Victim pane only: its payloads are the ones these tests send", async () => {
  const lesson = "A03/command-injection/eval.md";
  assert.deepEqual(await demoFences(lesson), [], "no attacker-terminal step");
  assert.deepEqual(await demoFences(lesson, "victim"), ["shell_exec('id')", "implode(' ', scandir('/var/www/src'))", "shell_exec('id')", "('shell_ex' . 'ec')('id')", "shell_exec('id')"]);
});
