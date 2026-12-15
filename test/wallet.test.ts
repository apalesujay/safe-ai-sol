import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { Wallet } from "../src/services/wallet.ts";

describe("wallet operations", () => {
  let wallet: Wallet;
  let a: string;
  let b: string;

  beforeEach(() => {
    wallet = new Wallet(":memory:");
    a = wallet.create().id;
    b = wallet.create().id;
    wallet.deposit(a, 100);
  });

  afterEach(() => wallet.close());

  test("a transfer may spend the exact balance", () => {
    wallet.transfer(a, b, 100);
    expect(wallet.balance(a).balancePaise).toBe(0);
    expect(wallet.balance(b).balancePaise).toBe(100);
  });

  test("a refused transfer leaves its key available for a later successful retry", () => {
    const transfer = () => wallet.transfer(a, b, 101, "payment");
    expect(transfer).toThrow(expect.objectContaining({ code: "INSUFFICIENT_FUNDS" }));
    wallet.deposit(a, 1);
    const receipt = transfer();
    expect(transfer()).toEqual(receipt);
    expect(wallet.balance(a).balancePaise).toBe(0);
    expect(wallet.balance(b).balancePaise).toBe(101);
  });

  test("overdraft and self-transfer are refused without changing either balance", () => {
    expect(() => wallet.transfer(a, b, 101)).toThrow(
      expect.objectContaining({ code: "INSUFFICIENT_FUNDS" }),
    );
    expect(() => wallet.transfer(a, a, 1)).toThrow(
      expect.objectContaining({ code: "SAME_ACCOUNT" }),
    );
    expect(wallet.balance(a).balancePaise).toBe(100);
    expect(wallet.balance(b).balancePaise).toBe(0);
  });

  test("a missing or full recipient rolls back the sender debit", () => {
    expect(() => wallet.transfer(a, "missing", 1)).toThrow(
      expect.objectContaining({ code: "ACCOUNT_NOT_FOUND" }),
    );
    wallet.deposit(b, Number.MAX_SAFE_INTEGER);
    expect(() => wallet.transfer(a, b, 1)).toThrow(
      expect.objectContaining({ code: "BALANCE_LIMIT" }),
    );
    expect(wallet.balance(a).balancePaise).toBe(100);
    expect(wallet.balance(b).balancePaise).toBe(Number.MAX_SAFE_INTEGER);
  });

  test("amounts must be positive safe integers", () => {
    for (const amount of [-1, 0, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => wallet.deposit(a, amount)).toThrow(
        expect.objectContaining({ code: "INVALID_AMOUNT" }),
      );
      expect(() => wallet.transfer(a, b, amount)).toThrow(
        expect.objectContaining({ code: "INVALID_AMOUNT" }),
      );
    }
  });
});

describe("file-backed wallet", () => {
  let directory: string;
  let path: string;
  let wallet: Wallet;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "wallet-test-"));
    path = join(directory, "test.sqlite");
    wallet = new Wallet(path);
  });

  afterEach(() => {
    wallet.close();
    rmSync(directory, { recursive: true, force: true });
  });

  test("balances and original responses survive closing and reopening the database", () => {
    const a = wallet.create("create-a");
    const b = wallet.create();
    const deposit = wallet.deposit(a.id, 100, "deposit-a");
    const transfer = wallet.transfer(a.id, b.id, 20, "transfer");
    wallet.deposit(b.id, 10);
    wallet.close();

    wallet = new Wallet(path);
    expect(wallet.create("create-a")).toEqual(a);
    expect(wallet.deposit(a.id, 100, "deposit-a")).toEqual(deposit);
    expect(wallet.transfer(a.id, b.id, 20, "transfer")).toEqual(transfer);
    expect(() => wallet.transfer(a.id, b.id, 21, "transfer")).toThrow(
      expect.objectContaining({ code: "IDEMPOTENCY_CONFLICT" }),
    );
    expect(() => wallet.create("transfer")).toThrow(
      expect.objectContaining({ code: "IDEMPOTENCY_CONFLICT" }),
    );
    expect(wallet.balance(a.id).balancePaise).toBe(80);
    expect(wallet.balance(b.id).balancePaise).toBe(30);
  });

  test("four independent writers conserve money, reject overdrafts and apply one shared retry", async () => {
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
    try {
      // Start the race only once all four independent connections are open.
      await Promise.all(workers.map((worker) => once(worker, "message")));
      const counts = await Promise.all(
        workers.map(async (worker) => {
          const result = once(worker, "message");
          worker.postMessage("start");
          return Number((await result)[0]);
        }),
      );
      expect(counts.reduce((total, n) => total + n, 0)).toBe(50);
      const remaining = wallet.balance(from).balancePaise;
      const received = wallet.balance(to).balancePaise;
      expect(remaining).toBe(0);
      expect(received).toBe(51);
      expect(remaining + received).toBe(51);
    } finally {
      await Promise.all(workers.map((worker) => worker.terminate()));
    }
  }, 15_000);
});
