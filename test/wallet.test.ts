import assert from "node:assert/strict";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Wallet } from "../src/services/wallet.ts";

function databasePath(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "wallet-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "test.sqlite");
}

function setup(t: TestContext) {
  const wallet = new Wallet(":memory:");
  t.after(() => wallet.close());
  const a = wallet.create().id;
  const b = wallet.create().id;
  wallet.deposit(a, 100);
  return { wallet, a, b };
}

test("a transfer may spend the exact balance", (t) => {
  const { wallet, a, b } = setup(t);
  wallet.transfer(a, b, 100);
  assert.equal(wallet.balance(a).balancePaise, 0);
  assert.equal(wallet.balance(b).balancePaise, 100);
});

test("overdraft and self-transfer are refused without changing either balance", (t) => {
  const { wallet, a, b } = setup(t);
  assert.throws(() => wallet.transfer(a, b, 101), { code: "INSUFFICIENT_FUNDS" });
  assert.throws(() => wallet.transfer(a, a, 1), { code: "SAME_ACCOUNT" });
  assert.equal(wallet.balance(a).balancePaise, 100);
  assert.equal(wallet.balance(b).balancePaise, 0);
});

test("a missing or full recipient rolls back the sender debit", (t) => {
  const { wallet, a, b } = setup(t);
  assert.throws(() => wallet.transfer(a, "missing", 1), { code: "ACCOUNT_NOT_FOUND" });
  wallet.deposit(b, Number.MAX_SAFE_INTEGER);
  assert.throws(() => wallet.transfer(a, b, 1), { code: "BALANCE_LIMIT" });
  assert.equal(wallet.balance(a).balancePaise, 100);
  assert.equal(wallet.balance(b).balancePaise, Number.MAX_SAFE_INTEGER);
});

test("amounts must be positive safe integers", (t) => {
  const { wallet, a, b } = setup(t);
  for (const amount of [-1, 0, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => wallet.deposit(a, amount), { code: "INVALID_AMOUNT" });
    assert.throws(() => wallet.transfer(a, b, amount), { code: "INVALID_AMOUNT" });
  }
});

test("balances and original responses survive closing and reopening the database", (t) => {
  const path = databasePath(t);
  const first = new Wallet(path);
  const a = first.create("create-a");
  const b = first.create();
  const deposit = first.deposit(a.id, 100, "deposit-a");
  const transfer = first.transfer(a.id, b.id, 20, "transfer");
  first.deposit(b.id, 10);
  first.close();

  const next = new Wallet(path);
  t.after(() => next.close());
  assert.deepEqual(next.create("create-a"), a);
  assert.deepEqual(next.deposit(a.id, 100, "deposit-a"), deposit);
  assert.deepEqual(next.transfer(a.id, b.id, 20, "transfer"), transfer);
  assert.throws(() => next.transfer(a.id, b.id, 21, "transfer"), { code: "IDEMPOTENCY_CONFLICT" });
  assert.throws(() => next.create("transfer"), { code: "IDEMPOTENCY_CONFLICT" });
  assert.equal(next.balance(a.id).balancePaise, 80);
  assert.equal(next.balance(b.id).balancePaise, 30);
});

test("four independent writers conserve money, reject overdrafts and apply one shared retry", {
  timeout: 15000,
}, async (t) => {
  const path = databasePath(t);
  const wallet = new Wallet(path);
  const from = wallet.create().id;
  const to = wallet.create().id;
  wallet.deposit(from, 51);

  const workers = Array.from(
    { length: 4 },
    () =>
      new Worker(new URL("./support/transfer-worker.ts", import.meta.url), {
        workerData: { path, from, to },
      }),
  );
  t.after(async () => {
    await Promise.all(workers.map((worker) => worker.terminate()));
    wallet.close();
  });

  await Promise.all(workers.map((worker) => once(worker, "message")));
  const counts = await Promise.all(
    workers.map(async (worker) => {
      const result = once(worker, "message");
      worker.postMessage("start");
      return Number((await result)[0]);
    }),
  );
  assert.equal(
    counts.reduce((total, n) => total + n, 0),
    50,
  );
  const remaining = wallet.balance(from).balancePaise;
  const received = wallet.balance(to).balancePaise;
  assert.equal(remaining, 0);
  assert.equal(received, 51);
  assert.equal(remaining + received, 51);
});
