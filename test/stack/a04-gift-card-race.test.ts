// A04 gift-card-race: Anna's gift card page shows card GC-2611-7305 (500 SEK; 949 in Naive), its history and "Buy with
// your gift card: Knitted mittens, grey · 449 SEK". A purchase reads the balance, waits for Fjordpay's screening (about
// 600 ms) and writes it back. Vulnerable: two requests at once both read 500 and both write 51 (two orders, one debit).
// Naive locks per session: the same two requests answer 303 and 409, and two sessions double-spend again. Fixed takes
// the money in one conditional UPDATE before the screening: one 303, one 402, and a declined screening credits it back.
// Review Focus 2: each outcome 50 times in one attacker shell while 20 page-load loops run alongside (P13, T1-S3).
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a04Base, a04Screening, closeTraceCursors, demoFence, demoFences, getPage, inAttacker, postForm, resetA04Shop, restoreShopUsers, shopSql, traceCursor } from "./helpers.ts";
import { GIFT_CARD_RACE, GIFT_CARD_RACE_OUTCOMES, GIFT_DECLINED, GIFT_IN_PROGRESS, GIFT_TOO_LOW, GIFT_UNKNOWN_CARD } from "./a04-payloads.ts";

const ID = "gift-card-race";
const LESSON = "A04/race-conditions/gift-card-race.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const base = (mode: Mode) => a04Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const SEED: Record<Mode, number> = { vulnerable: 500, naive: 949, fixed: 500 };
const URL_OF = (mode: Mode) => `http://10.68.0.11:3000/v/${ID}/${mode}`;
const W = `-w '%{http_code} %{redirect_url}\\n'`;
const signInFence = (mode: Mode, jar: string = mode) => `curl -s -o /dev/null -c ~/${jar}.jar -d 'customer=anna.berg&secret=midsommar-pole-7' ${URL_OF(mode)}/login`; // secret-scan:allow
const parallelFence = (mode: Mode) => `curl -s -Z --parallel-immediate -b ~/${mode}.jar -d '${GIFT_CARD_RACE.body}' ${W} -o /dev/null -o /dev/null '${URL_OF(mode)}/buy?try=[1-2]'`;
const twoSessionsFence = (mode: Mode) => `(for j in ${mode} ${mode}-2; do curl -s -b ~/$j.jar -d '${GIFT_CARD_RACE.body}' ${W} -o /dev/null ${URL_OF(mode)}/buy & done; wait)`;
const fixedSignIns = `for j in fixed fixed-2; do curl -s -o /dev/null -c ~/$j.jar -d 'customer=anna.berg&secret=midsommar-pole-7' ${URL_OF("fixed")}/login; done`; // secret-scan:allow
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#39;|&#x27;)");
const alert = (message: string) => new RegExp(`<p class="alert" role="alert">${escaped(message)}</p>`);
const sekText = (n: number) => `${n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("en-GB").replace(/,/g, "\u202f")} SEK`;

before(restoreShopUsers);
beforeEach(resetA04Shop);
afterEach(closeTraceCursors);

/** The attacker's lines; fails the test on a non-zero exit. */
async function attacker(lines: string[], timeoutMs = 10_000): Promise<string> {
  const r = await inAttacker(lines, timeoutMs);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim();
}

/** The status codes a fence's curls print, sorted: "303,409". */
const codesOf = (out: string) => out.split("\n").map((l) => l.trim().split(" ")[0]!).sort().join(",");

/** Anna's browser session in the mode; the sign-in lands on her gift card. */
async function signIn(mode: Mode): Promise<string> {
  const r = await postForm(`${base(mode)}login`, ANNA);
  assert.equal(r.status, 303, `${mode}: sign-in`);
  assert.equal(r.location, "giftcard", `${mode}: the sign-in lands on the gift card`);
  return r.setCookies.map((c) => c.split(";")[0]!).join("; ");
}

/** The card in the database: balance, and its history as deltas (oldest first). */
async function dbCard(mode: Mode, code: string = GIFT_CARD_RACE.code): Promise<{ balance: number; history: number[] }> {
  const balance = Number((await shopSql(`SELECT balance FROM nordvik_a04.a04_giftcards WHERE scope = '${ID}/${mode}' AND code = '${code}'`)).trim());
  const lines = (await shopSql(`SELECT delta FROM nordvik_a04.a04_giftcard_history WHERE scope = '${ID}/${mode}' AND code = '${code}' ORDER BY id`)).trim();
  return { balance, history: lines === "" ? [] : lines.split("\n").map(Number) };
}

/** The mode's orders as `status:payment:charged`, oldest first. */
async function dbOrders(mode: Mode): Promise<string[]> {
  const out = (await shopSql(`SELECT CONCAT(status, ':', payment, ':', charged) FROM nordvik_a04.a04_orders WHERE scope = '${ID}/${mode}' ORDER BY id`)).trim();
  return out === "" ? [] : out.split("\n");
}

/** Anna's gift card page: its balance and history amounts as the page writes them (newest first). */
async function cardPage(mode: Mode, cookie: string, path = "giftcard") {
  const page = await getPage(`${base(mode)}${path}`, cookie);
  assert.equal(page.status, 200, `${mode}: the gift card page`);
  const balance = /<h1>Gift card GC-2611-7305<\/h1><p class="order-total">Balance <strong>([^<]+)<\/strong><\/p>/.exec(page.text)?.[1];
  const lines = [...page.text.matchAll(/<tr><td class="nowrap">[^<]+<\/td><td>(?:Loaded|<a href="[^"]+">Order #\d+<\/a>)<\/td><td class="num">([^<]+)<\/td><\/tr>/g)].map((m) => m[1]!);
  return { text: page.text, balance, lines };
}

test("the lesson's fences are the brief's: sign-ins, the parallel and the two-session curls, the gift card page", async () => {
  assert.deepEqual(await demoFences(LESSON), [
    signInFence("vulnerable"),
    parallelFence("vulnerable"),
    signInFence("naive"),
    parallelFence("naive"),
    signInFence("naive", "naive-2"),
    twoSessionsFence("naive"),
    fixedSignIns,
    twoSessionsFence("fixed"),
  ]);
  assert.deepEqual(await demoFences(LESSON, "victim"), Array(3).fill([ANNA.customer, ANNA.secret]).flat());
  assert.deepEqual(await demoFences(LESSON, "victim-link"), Array(3).fill("giftcard"));
  for (const other of ["victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("the gift card page needs a sign-in; Anna's shows her card's balance and load, the mittens and a quiet card field", async () => {
  for (const mode of MODES) {
    for (const [path, r] of [["giftcard", await getPage(`${base(mode)}giftcard`)], ["buy", await postForm(`${base(mode)}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code })]] as const) {
      assert.deepEqual([r.status, r.location], [303, `/v/${ID}/${mode}/login`], `${mode} ${path}`);
    }
    const page = await cardPage(mode, await signIn(mode));
    assert.equal(page.balance, sekText(SEED[mode]), mode);
    assert.deepEqual(page.lines, [`+${sekText(SEED[mode])}`], mode);
    assert.match(page.text, /Buy with your gift card:<\/strong> Knitted mittens, grey · 449 SEK/, mode);
    assert.match(page.text, /<input name="giftcard" maxlength="32" autocomplete="off"[^>]*data-1p-ignore/, mode);
    assert.match(page.text, new RegExp(`<form method="post" action="/v/${ID}/${mode}/buy"`), mode);
  }
});

test("the landing table, through the lesson's own fences: Vulnerable 51 SEK and two orders; Naive 303/409, then two 303s; Fixed 303/402", async () => {
  // Vulnerable: the jar, then the parallel fence.
  const v = await attacker([signInFence("vulnerable"), parallelFence("vulnerable")]);
  assert.equal(codesOf(v), "303,303", v);
  assert.match(v, new RegExp(`^303 ${escaped(URL_OF("vulnerable"))}/giftcard\\?order=\\d+$`, "m"));
  assert.deepEqual(await dbCard("vulnerable"), { balance: 51, history: [500, -449, -449] });
  assert.deepEqual(await dbOrders("vulnerable"), ["placed:giftcard:449", "placed:giftcard:449"]);
  const vPage = await cardPage("vulnerable", await signIn("vulnerable"));
  assert.equal(vPage.balance, "51 SEK");
  assert.deepEqual(vPage.lines, ["−449 SEK", "−449 SEK", "+500 SEK"]);

  // Naive: the plain attempt is refused once (and buys one pair), then two sessions spend 500 twice.
  const plain = await attacker([signInFence("naive"), parallelFence("naive")]);
  assert.equal(codesOf(plain), "303,409", plain);
  assert.deepEqual(await dbCard("naive"), { balance: 500, history: [949, -449] });
  const bypass = await attacker([signInFence("naive", "naive-2"), twoSessionsFence("naive")]);
  assert.equal(codesOf(bypass), "303,303", bypass);
  assert.deepEqual(await dbCard("naive"), { balance: 51, history: [949, -449, -449, -449] });
  assert.equal((await dbOrders("naive")).length, 3);
  const nPage = await cardPage("naive", await signIn("naive"));
  assert.equal(nPage.balance, "51 SEK");
  assert.deepEqual(nPage.lines, ["−449 SEK", "−449 SEK", "−449 SEK", "+949 SEK"]);

  // Fixed: two sessions, one purchase.
  const f = await attacker([fixedSignIns, twoSessionsFence("fixed")]);
  assert.equal(codesOf(f), "303,402", f);
  assert.deepEqual(await dbCard("fixed"), { balance: 51, history: [500, -449] });
  assert.deepEqual(await dbOrders("fixed"), ["placed:giftcard:449"]);
  const fPage = await cardPage("fixed", await signIn("fixed"));
  assert.equal(fPage.balance, "51 SEK");
  assert.deepEqual(fPage.lines, ["−449 SEK", "+500 SEK"]);
});

test("vulnerable: the trace shows both purchases read 500 and both wrote 51", async () => {
  const trace = await traceCursor(ID, "shop", "vulnerable");
  await attacker([signInFence("vulnerable"), parallelFence("vulnerable")]);
  // Two distinct events of each: next() finds without consuming, so the second excludes the first.
  const twice = async (detail: string) => {
    const is = (x: Record<string, unknown>) => x["mode"] === "vulnerable" && x["kind"] === "note" && x["detail"] === detail;
    const first = await trace.next(is);
    return [first, await trace.next((x) => is(x) && x !== first)];
  };
  assert.equal((await twice(`giftcard: read ${GIFT_CARD_RACE.code}'s balance: 500 SEK`)).length, 2);
  assert.equal((await twice(`giftcard: wrote ${GIFT_CARD_RACE.code}'s balance: 51 SEK`)).length, 2);
});

/**
 * Review Focus 2 (P13, T1-S3): one attack, 50 times in one attacker shell, while 20 loops load the shop's pages. Each
 * run buys with its own fresh 500 SEK card (GC-9000-00nn, seeded by the test), so no reset is needed between runs. The
 * fence is the lesson's own, with the card code swapped. Returns every run's codes.
 */
async function fiftyRuns(mode: Mode, fence: string, jars: string[]): Promise<string[]> {
  const codes = Array.from({ length: 50 }, (_, i) => `GC-9000-${String(i + 1).padStart(4, "0")}`);
  await shopSql(
    `INSERT INTO nordvik_a04.a04_giftcards (scope, code, customer, balance) VALUES ${codes.map((c) => `('${ID}/${mode}', '${c}', 'anna.berg', 500)`).join(", ")}`,
  );
  const swapped = fence.replace(`giftcard=${GIFT_CARD_RACE.code}'`, `giftcard='"$c"`);
  assert.notEqual(swapped, fence, "the fence names the card");
  const out = await attacker(
    [
      ...jars,
      // The load: 20 loops, each one curl at a time reusing its connection for 100 loads of the gift card page and
      // 100 of the shop's front page (a new connection per load would run the box out of ports). A stop file ends
      // them, and `wait` collects every loop, so nothing is left running in the attacker box.
      "stop=~/.gift-card-race-load-stop; count=~/.gift-card-race-load-count; rm -f $stop $count; pids=''",
      `for k in $(seq 20); do (while [ ! -e $stop ]; do curl -s -b ~/${mode}.jar '${URL_OF(mode)}/giftcard?n=[1-100]' 'http://10.68.0.11:3000/?n=[1-100]'; printf x >> $count; done) >/dev/null 2>&1 & pids="$pids $!"; done`,
      `for i in $(seq 1 50); do c=$(printf 'GC-9000-%04d' "$i"); echo "$c $(${swapped} | awk '{print $1}' | sort | paste -sd, -)"; done`,
      "touch $stop; wait $pids; echo \"load $(( $(wc -c < $count) * 200 ))\"; rm -f $stop $count",
    ],
    150_000,
  );
  const lines = out.split("\n");
  const load = Number(/^load (\d+)$/.exec(lines.pop() ?? "")?.[1]);
  assert.ok(load >= 1000, `${mode}: the load ran alongside (${load} page loads)`);
  console.log(`# ${mode}: ${load} page loads alongside the 50 runs`);
  return lines;
}

/** Every run's card afterwards, as `balance:history lines`, and the orders the 50 runs placed. */
async function fiftyCards(mode: Mode): Promise<{ cards: string[]; orders: number }> {
  const cards = (await shopSql(
    `SELECT CONCAT(c.balance, ':', (SELECT COUNT(*) FROM nordvik_a04.a04_giftcard_history h WHERE h.scope = c.scope AND h.code = c.code)) FROM nordvik_a04.a04_giftcards c WHERE c.scope = '${ID}/${mode}' AND c.code LIKE 'GC-9000-%' ORDER BY c.code`,
  )).trim().split("\n");
  const orders = Number((await shopSql(`SELECT COUNT(*) FROM nordvik_a04.a04_orders WHERE scope = '${ID}/${mode}'`)).trim());
  return { cards, orders };
}

test("Review Focus 2: each outcome 50 times under load: Vulnerable and Naive's two sessions 50/50, Naive's one jar 409 50/50, Fixed 0/50", { timeout: 300_000 }, async () => {
  const cases: Array<{ name: string; mode: Mode; fence: string; jars: string[]; expect: { codes: string; balance: number; orders: number } }> = [
    { name: "vulnerable, one jar", mode: "vulnerable", fence: await demoFence(LESSON, "attacker-terminal", /--parallel-immediate -b ~\/vulnerable\.jar/), jars: [signInFence("vulnerable")], expect: GIFT_CARD_RACE_OUTCOMES.vulnerable.parallel },
    { name: "naive, one jar", mode: "naive", fence: await demoFence(LESSON, "attacker-terminal", /--parallel-immediate -b ~\/naive\.jar/), jars: [signInFence("naive")], expect: GIFT_CARD_RACE_OUTCOMES.naive.parallel },
    { name: "naive, two sessions", mode: "naive", fence: await demoFence(LESSON, "attacker-terminal", /for j in naive naive-2/), jars: [signInFence("naive"), signInFence("naive", "naive-2")], expect: GIFT_CARD_RACE_OUTCOMES.naive.twoSessions },
    { name: "fixed, two sessions", mode: "fixed", fence: await demoFence(LESSON, "attacker-terminal", /for j in fixed fixed-2; do curl -s -b/), jars: [fixedSignIns], expect: GIFT_CARD_RACE_OUTCOMES.fixed.twoSessions },
  ];
  for (const c of cases) {
    await resetA04Shop();
    const started = Date.now();
    const runs = await fiftyRuns(c.mode, c.fence, c.jars);
    assert.equal(runs.length, 50, `${c.name}: ${runs.join(" | ")}`);
    const wrong = runs.filter((r) => r.split(" ")[1] !== c.expect.codes);
    assert.deepEqual(wrong, [], `${c.name}: every run answers ${c.expect.codes}`);
    const { cards, orders } = await fiftyCards(c.mode);
    // History lines: the purchases (the test's cards have no load line).
    assert.deepEqual([...new Set(cards)], [`${c.expect.balance}:${c.expect.orders}`], `${c.name}: every card`);
    assert.equal(orders, 50 * c.expect.orders, c.name);
    console.log(`# ${c.name}: 50/50 ${c.expect.codes}, ${Math.round((Date.now() - started) / 1000)} s`);
  }
});

test("the honest customer: one purchase on the page's own form takes 449 SEK and places the order, in every mode", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    const r = await postForm(`${base(mode)}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, cookie);
    assert.equal(r.status, 303, mode);
    const id = Number(/^\/v\/gift-card-race\/\w+\/giftcard\?order=(\d+)$/.exec(r.location ?? "")?.[1]);
    assert.ok(id > 0, `${mode}: ${r.location}`);
    const page = await cardPage(mode, cookie, `giftcard?order=${id}`);
    assert.match(page.text, new RegExp(`<p class="check-result" role="status">Thank you! Order #${id} is placed · 449 SEK paid with your gift card\\.</p>`), mode);
    assert.equal(page.balance, sekText(SEED[mode] - 449), mode);
    assert.deepEqual(await dbCard(mode), { balance: SEED[mode] - 449, history: [SEED[mode], -449] }, mode);
    assert.deepEqual(await dbOrders(mode), ["placed:giftcard:449"], mode);
    const orders = await getPage(`${base(mode)}orders`, cookie);
    assert.match(orders.text, new RegExp(`#${id}</a></td><td class="cell-clip">Knitted mittens, grey × 1</td>[\\s\\S]*?Paid with gift card`), mode);
  }
});

test("a declined screening: Fixed credits the card back, no order; Vulnerable writes nothing; Naive's lock is free again", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    await a04Screening("POST");
    try {
      const r = await postForm(`${base(mode)}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, cookie);
      assert.equal(r.status, 402, mode);
      assert.match(r.text, alert(GIFT_DECLINED), mode);
    } finally {
      await a04Screening("DELETE");
    }
    assert.deepEqual(await dbCard(mode), { balance: SEED[mode], history: [SEED[mode]] }, `${mode}: the card as it was`);
    assert.deepEqual(await dbOrders(mode), [], mode);
    // The same session pays at once afterwards: Naive's lock was released by the decline.
    const again = await postForm(`${base(mode)}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, cookie);
    assert.equal(again.status, 303, `${mode}: the next purchase`);
  }
});

test("a card Anna doesn't have, or a blank or malformed code, answers We don't know that gift card. in every mode", async () => {
  // Test-only: Erik's card in each mode (resetA04Shop removes it).
  await shopSql(`INSERT INTO nordvik_a04.a04_giftcards (scope, code, customer, balance) VALUES ${MODES.map((m) => `('${ID}/${m}', 'GC-1111-2222', 'erik.lund', 500)`).join(", ")}`);
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    for (const code of ["GC-0000-0000", "GC-1111-2222", "", "GC-2611-7305' OR '1'='1", "x".repeat(40)]) {
      const r = await postForm(`${base(mode)}buy`, { item: "mittens", giftcard: code }, cookie);
      assert.equal(r.status, 404, `${mode}: ${code}`);
      assert.match(r.text, alert(GIFT_UNKNOWN_CARD), `${mode}: ${code}`);
    }
    assert.deepEqual(await dbCard(mode), { balance: SEED[mode], history: [SEED[mode]] }, mode);
    assert.equal((await dbCard(mode, "GC-1111-2222")).balance, 500, `${mode}: Erik's card untouched`);
    assert.deepEqual(await dbOrders(mode), [], mode);
  }
});

test("Naive refuses a second payment while one runs in the same session (409), Fixed refuses a card that is too low (402)", async () => {
  const cookie = await signIn("naive");
  const both = await Promise.all([0, 1].map(() => postForm(`${base("naive")}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, cookie)));
  assert.deepEqual(both.map((r) => r.status).sort(), [303, 409]);
  assert.match(both.find((r) => r.status === 409)!.text, alert(GIFT_IN_PROGRESS));
  const fixed = await signIn("fixed");
  assert.equal((await postForm(`${base("fixed")}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, fixed)).status, 303);
  const low = await postForm(`${base("fixed")}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, fixed);
  assert.equal(low.status, 402);
  assert.match(low.text, alert(GIFT_TOO_LOW));
  assert.deepEqual(await dbCard("fixed"), { balance: 51, history: [500, -449] });
});

test("a full history scope: the purchase answers 503, the money goes back on the card and no order is placed", async () => {
  // Test-only seeding (resetA04Shop removes it): 200 history lines fill gift-card-race/fixed's scope.
  await shopSql(
    "INSERT INTO nordvik_a04.a04_giftcard_history (scope, code, delta, order_id) " +
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200) SELECT '${ID}/fixed', 'GC-0000-0000', 1, NULL FROM n`,
  );
  const r = await postForm(`${base("fixed")}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, await signIn("fixed"));
  assert.equal(r.status, 503);
  assert.match(r.text, /<p class="alert" role="alert">The shop can(&#39;|&#x27;|')t take more orders right now\. Please try again later\.<\/p>/);
  assert.equal((await dbCard("fixed")).balance, 500, "credited back");
  assert.deepEqual(await dbOrders("fixed"), []);
});

test("per-mode state: Vulnerable's double spend never shows in Naive or Fixed", async () => {
  await attacker([signInFence("vulnerable"), parallelFence("vulnerable")]);
  for (const mode of ["naive", "fixed"] as const) {
    const page = await cardPage(mode, await signIn(mode));
    assert.equal(page.balance, sekText(SEED[mode]), mode);
    assert.deepEqual(await dbOrders(mode), [], mode);
  }
});

test("Review Focus 1: Vulnerable lands, Reset, lands again", async () => {
  for (let round = 0; round < 2; round++) {
    if (round === 1) await resetA04Shop();
    assert.equal((await dbCard("vulnerable")).balance, 500, `round ${round}: a full card`);
    assert.equal(codesOf(await attacker([signInFence("vulnerable"), parallelFence("vulnerable")])), "303,303", `round ${round}`);
    const page = await cardPage("vulnerable", await signIn("vulnerable"));
    assert.equal(page.balance, "51 SEK", `round ${round}`);
    assert.deepEqual(page.lines, ["−449 SEK", "−449 SEK", "+500 SEK"], `round ${round}`);
  }
});
