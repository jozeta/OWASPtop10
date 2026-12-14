import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECK_VIOLATED, TransferRefused, creditStoreOf, parseMove } from "../../targets/shop/src/variants/transfer-without-rollback/credit.ts";
import type { CreditSession, CreditStore, MoveToGiftCard } from "../../targets/shop/src/variants/transfer-without-rollback/credit.ts";
import { moveToGiftCard as vulnerable } from "../../targets/shop/src/variants/transfer-without-rollback/vulnerable.ts";
import { moveToGiftCard as naive } from "../../targets/shop/src/variants/transfer-without-rollback/naive.ts";
import { moveToGiftCard as fixed } from "../../targets/shop/src/variants/transfer-without-rollback/fixed.ts";

// A10:2025 transfer-without-rollback: the move form's bounds (the same in every mode) and each mode's moveToGiftCard
// against a recording store whose debit can fail the way MySQL fails it (Task 4's spike: plain Errors with a `code`).

test("parseMove: an amount from 1 to 10 000 and a memo of at most 200 characters (Review Focus 3)", () => {
  assert.deepEqual(parseMove({ amount: "1" }), { amount: 1, memo: "" });
  assert.deepEqual(parseMove({ amount: "10000", memo: "Thanks" }), { amount: 10000, memo: "Thanks" });
  assert.deepEqual(parseMove({ amount: "500", memo: "m".repeat(200) }), { amount: 500, memo: "m".repeat(200) });
  for (const amount of ["0", "-5", "1e3", "10001", "abc", "", " 5", "05", "99999", ["5", "5"], 5, undefined]) {
    assert.equal(parseMove({ amount, memo: "" }), "amount", JSON.stringify(amount));
  }
  assert.equal(parseMove(undefined), "amount");
  assert.equal(parseMove({ amount: "500", memo: "m".repeat(201) }), "memo");
  assert.equal(parseMove({ amount: "500", memo: ["a", "b"] }), "memo");
});

type Call = string;

/** A store that records every call; `debitCredit` throws `fail` when given. */
function recording(fail?: { code: string }, rollbackFails = false): { store: CreditStore; calls: Call[] } {
  const calls: Call[] = [];
  const moves = (who: string) => ({
    async creditCard(amount: number) {
      calls.push(`${who}creditCard ${amount}`);
    },
    async debitCredit(amount: number, memo: string) {
      calls.push(`${who}debitCredit ${amount} ${memo}`);
      if (fail) throw Object.assign(new Error(`failed: ${fail.code}`), fail);
    },
    async undoCardCredit(amount: number) {
      calls.push(`${who}undoCardCredit ${amount}`);
    },
  });
  const store: CreditStore = {
    ...moves(""),
    async session(): Promise<CreditSession> {
      calls.push("session");
      let discarded = false;
      return {
        ...moves("tx."),
        async begin() {
          calls.push("tx.begin");
        },
        async commit() {
          calls.push("tx.commit");
        },
        async rollback() {
          calls.push("tx.rollback");
          if (rollbackFails) throw Object.assign(new Error("connection lost"), { code: "PROTOCOL_CONNECTION_LOST" });
        },
        release() {
          if (!discarded) calls.push("tx.release");
        },
        discard() {
          discarded = true;
          calls.push("tx.discard");
        },
      };
    },
  };
  return { store, calls };
}

const CHECK = { code: CHECK_VIOLATED };
const TOO_LONG = { code: "ER_DATA_TOO_LONG" };
const MEMO = "Happy birthday Maja, from all of us at the office!";

async function outcome(move: MoveToGiftCard, fail?: { code: string }): Promise<{ calls: Call[]; err: unknown }> {
  const { store, calls } = recording(fail);
  const original = console.error;
  console.error = () => {};
  try {
    await move(store, 5000, MEMO);
    return { calls, err: undefined };
  } catch (err) {
    return { calls, err };
  } finally {
    console.error = original;
  }
}

test("CHECK_VIOLATED is MySQL's code for a failed CHECK constraint", () => {
  assert.equal(CHECK_VIOLATED, "ER_CHECK_CONSTRAINT_VIOLATED");
});

test("vulnerable: credits the card, then debits; any error is rethrown and nothing is undone", async () => {
  for (const fail of [CHECK, TOO_LONG]) {
    const { calls, err } = await outcome(vulnerable, fail);
    assert.deepEqual(calls, ["creditCard 5000", `debitCredit 5000 ${MEMO}`], fail.code);
    assert.equal((err as { code?: string }).code, fail.code);
    assert.ok(!(err instanceof TransferRefused));
  }
});

test("naive: undoes the card's credit and refuses only for the check; another error is rethrown with the card credited", async () => {
  const check = await outcome(naive, CHECK);
  assert.deepEqual(check.calls, ["creditCard 5000", `debitCredit 5000 ${MEMO}`, "undoCardCredit 5000"]);
  assert.ok(check.err instanceof TransferRefused);
  assert.equal((check.err as TransferRefused).reason, "not-enough");
  const long = await outcome(naive, TOO_LONG);
  assert.deepEqual(long.calls, ["creditCard 5000", `debitCredit 5000 ${MEMO}`]);
  assert.equal((long.err as { code?: string }).code, "ER_DATA_TOO_LONG");
  assert.ok(!(long.err instanceof TransferRefused));
});

test("fixed: both writes in one transaction; any error rolls back, logs and refuses with nothing moved", async () => {
  for (const fail of [CHECK, TOO_LONG]) {
    const logged: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void logged.push(args);
    const { store, calls } = recording(fail);
    let err: unknown;
    try {
      await fixed(store, 5000, MEMO);
    } catch (e) {
      err = e;
    } finally {
      console.error = original;
    }
    assert.deepEqual(calls, ["session", "tx.begin", "tx.creditCard 5000", `tx.debitCredit 5000 ${MEMO}`, "tx.rollback", "tx.release"], fail.code);
    assert.ok(err instanceof TransferRefused, fail.code);
    assert.equal((err as TransferRefused).reason, "nothing-moved");
    assert.equal(logged.length, 1, "one log line");
    assert.match(String(logged[0]![0]), new RegExp(fail.code));
  }
});

test("an honest move: every mode credits and debits, no undo; fixed commits and releases", async () => {
  for (const [name, move] of [["vulnerable", vulnerable], ["naive", naive]] as const) {
    const { calls, err } = await outcome(move);
    assert.equal(err, undefined, name);
    assert.deepEqual(calls, ["creditCard 5000", `debitCredit 5000 ${MEMO}`], name);
  }
  const { calls, err } = await outcome(fixed);
  assert.equal(err, undefined);
  assert.deepEqual(calls, ["session", "tx.begin", "tx.creditCard 5000", `tx.debitCredit 5000 ${MEMO}`, "tx.commit", "tx.release"]);
});

test("the lesson is registered in all three modes", async () => {
  const { VARIANTS } = await import("../../targets/shop/src/variants/index.ts");
  assert.deepEqual(Object.keys(VARIANTS["transfer-without-rollback"] ?? {}), ["vulnerable", "naive", "fixed"]);
});

test("fixed: a failing rollback destroys the connection (no release) and still refuses with nothing moved", async () => {
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(String(args[0]));
  const { store, calls } = recording(CHECK, true);
  let err: unknown;
  try {
    await fixed(store, 5000, MEMO);
  } catch (e) {
    err = e;
  } finally {
    console.error = original;
  }
  assert.deepEqual(calls, ["session", "tx.begin", "tx.creditCard 5000", `tx.debitCredit 5000 ${MEMO}`, "tx.rollback", "tx.discard"]);
  assert.ok(err instanceof TransferRefused);
  assert.equal((err as TransferRefused).reason, "nothing-moved");
  assert.ok(logged.some((l) => l.includes(CHECK_VIOLATED)), "the original error is logged");
});

/** A pool whose UPDATEs match `rows` rows; records destroy/release on its one connection. */
function pool(rows: number, events: string[] = []) {
  const execute = async () => [{ affectedRows: rows }, undefined];
  const conn = {
    execute,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {
      events.push("rollback");
    },
    release: () => void events.push("release"),
    destroy: () => void events.push("destroy"),
  };
  return { db: { execute, getConnection: async () => conn }, events };
}
const depsOf = (db: unknown) => ({ db, variant: "transfer-without-rollback", mode: "fixed", trace: () => {} }) as never;

test("an UPDATE that matched no row throws, on the pool and on a connection", async () => {
  const { db } = pool(0);
  const store = creditStoreOf(depsOf(db), "anna");
  await assert.rejects(store.creditCard(5), /no row/);
  await assert.rejects(store.debitCredit(5, "m"), /no row/);
  await assert.rejects(store.undoCardCredit(5), /no row/);
  const tx = await store.session();
  await assert.rejects(tx.creditCard(5), /no row/);
  const ok = creditStoreOf(depsOf(pool(1).db), "anna");
  await ok.creditCard(5);
  await ok.debitCredit(5, "m");
  await ok.undoCardCredit(5);
});

test("discard destroys the connection and makes the later release a no-op; release alone releases once", async () => {
  const a = pool(1);
  const tx = await creditStoreOf(depsOf(a.db), "anna").session();
  tx.discard();
  tx.release();
  tx.discard();
  assert.deepEqual(a.events, ["destroy"]);
  const b = pool(1);
  const tx2 = await creditStoreOf(depsOf(b.db), "anna").session();
  tx2.release();
  tx2.release();
  assert.deepEqual(b.events, ["release"]);
});
