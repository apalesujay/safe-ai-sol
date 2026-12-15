import { expect, test } from "@jest/globals";
import { WalletDatabase } from "../src/services/database.ts";
import { testDatabase } from "./support/database.ts";

test("a failed receipt insert rolls back the balance and releases the transaction", async () => {
  const file = testDatabase();
  const db = new WalletDatabase(file.path);
  const where = { id: "a" };
  const receipt = { key: "key", request: "create", response: "original" };
  try {
    await db.write(async (tx) => {
      await tx.account.create({ data: where });
      await tx.receipt.create({ data: receipt });
    });

    await expect(
      db.write(async (tx) => {
        await tx.account.update({ where, data: { balancePaise: 100n } });
        await tx.receipt.create({ data: { ...receipt, response: "duplicate" } });
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    const balance = () => db.read((tx) => tx.account.findUniqueOrThrow({ where }));
    expect((await balance()).balancePaise).toBe(0n);
    expect(await db.read((tx) => tx.receipt.findUnique({ where: { key: "key" } }))).toEqual(
      receipt,
    );
    await db.write((tx) => tx.account.update({ where, data: { balancePaise: 50n } }));
    expect((await balance()).balancePaise).toBe(50n);
  } finally {
    await db.close();
    file.remove();
  }
});

test("SQLite rejects out-of-range balances even when the wallet is bypassed", async () => {
  const file = testDatabase();
  const db = new WalletDatabase(file.path);
  try {
    for (const balancePaise of [-1n, BigInt(Number.MAX_SAFE_INTEGER) + 1n]) {
      await expect(
        db.write((tx) => tx.account.create({ data: { id: "invalid", balancePaise } })),
      ).rejects.toThrow(/CHECK constraint failed/);
    }
    expect(await db.read((tx) => tx.account.count())).toBe(0);
  } finally {
    await db.close();
    file.remove();
  }
});
