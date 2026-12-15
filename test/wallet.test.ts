import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { Wallet } from "../src/services/wallet.ts";
import { testDatabase } from "./support/database.ts";

let file: ReturnType<typeof testDatabase>;
let wallet: Wallet;

beforeEach(() => {
  file = testDatabase();
  wallet = new Wallet(file.path);
});

afterEach(async () => {
  await wallet.close();
  file.remove();
});

describe("wallet operations", () => {
  let a: string;
  let b: string;

  beforeEach(async () => {
    a = (await wallet.create()).id;
    b = (await wallet.create()).id;
    await wallet.deposit(a, 100);
  });

  test("a transfer may spend the exact balance", async () => {
    await wallet.transfer(a, b, 100);
    expect((await wallet.balance(a)).balancePaise).toBe(0);
    expect((await wallet.balance(b)).balancePaise).toBe(100);
  });

  test("a refused transfer leaves its key available for a later successful retry", async () => {
    const transfer = () => wallet.transfer(a, b, 101, "payment");
    await expect(transfer()).rejects.toThrow(
      expect.objectContaining({ code: "INSUFFICIENT_FUNDS" }),
    );
    await wallet.deposit(a, 1);
    const receipt = await transfer();
    expect(await transfer()).toEqual(receipt);
    expect((await wallet.balance(a)).balancePaise).toBe(0);
    expect((await wallet.balance(b)).balancePaise).toBe(101);
  });

  test("overdraft and self-transfer are refused without changing either balance", async () => {
    await expect(wallet.transfer(a, b, 101)).rejects.toThrow(
      expect.objectContaining({ code: "INSUFFICIENT_FUNDS" }),
    );
    await expect(wallet.transfer(a, a, 1)).rejects.toThrow(
      expect.objectContaining({ code: "SAME_ACCOUNT" }),
    );
    expect((await wallet.balance(a)).balancePaise).toBe(100);
    expect((await wallet.balance(b)).balancePaise).toBe(0);
  });

  test("a missing or full recipient rolls back the sender debit", async () => {
    await expect(wallet.transfer(a, "missing", 1)).rejects.toThrow(
      expect.objectContaining({ code: "ACCOUNT_NOT_FOUND" }),
    );
    await wallet.deposit(b, Number.MAX_SAFE_INTEGER);
    await expect(wallet.transfer(a, b, 1)).rejects.toThrow(
      expect.objectContaining({ code: "BALANCE_LIMIT" }),
    );
    expect((await wallet.balance(a)).balancePaise).toBe(100);
    expect((await wallet.balance(b)).balancePaise).toBe(Number.MAX_SAFE_INTEGER);
  });

  test("amounts must be positive safe integers", async () => {
    for (const amount of [-1, 0, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(wallet.deposit(a, amount)).rejects.toThrow(
        expect.objectContaining({ code: "INVALID_AMOUNT" }),
      );
      await expect(wallet.transfer(a, b, amount)).rejects.toThrow(
        expect.objectContaining({ code: "INVALID_AMOUNT" }),
      );
    }
  });
});

describe("file-backed wallet", () => {
  test("balances and original responses survive closing and reopening the database", async () => {
    const a = await wallet.create("create-a");
    const b = await wallet.create();
    const deposit = await wallet.deposit(a.id, 100, "deposit-a");
    const transfer = await wallet.transfer(a.id, b.id, 20, "transfer");
    await wallet.deposit(b.id, 10);
    await wallet.close();

    wallet = new Wallet(file.path);
    expect(await wallet.create("create-a")).toEqual(a);
    expect(await wallet.deposit(a.id, 100, "deposit-a")).toEqual(deposit);
    expect(await wallet.transfer(a.id, b.id, 20, "transfer")).toEqual(transfer);
    await expect(wallet.transfer(a.id, b.id, 21, "transfer")).rejects.toThrow(
      expect.objectContaining({ code: "IDEMPOTENCY_CONFLICT" }),
    );
    await expect(wallet.create("transfer")).rejects.toThrow(
      expect.objectContaining({ code: "IDEMPOTENCY_CONFLICT" }),
    );
    expect((await wallet.balance(a.id)).balancePaise).toBe(80);
    expect((await wallet.balance(b.id)).balancePaise).toBe(30);
  });

  test("four independent writers conserve money, reject overdrafts and apply one shared retry", async () => {
    const from = (await wallet.create()).id;
    const to = (await wallet.create()).id;
    await wallet.deposit(from, 51);

    const workers = Array.from(
      { length: 4 },
      () =>
        new Worker(new URL("./support/transfer-worker.ts", import.meta.url), {
          workerData: { path: file.path, from, to },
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
      const remaining = (await wallet.balance(from)).balancePaise;
      const received = (await wallet.balance(to)).balancePaise;
      expect(remaining).toBe(0);
      expect(received).toBe(51);
      expect(remaining + received).toBe(51);
    } finally {
      await Promise.all(workers.map((worker) => worker.terminate()));
    }
  }, 15_000);
});
