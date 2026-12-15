import { expect, test } from "@jest/globals";
import { WalletDatabase } from "../src/services/database.ts";

test("a failed receipt insert rolls back the balance and releases the transaction", () => {
  const db = new WalletDatabase(":memory:");
  try {
    db.transaction(() => {
      db.createAccount("a");
      db.saveReceipt("key", "create", "original");
    });

    expect(() =>
      db.transaction(() => {
        db.setBalance("a", 100);
        db.saveReceipt("key", "deposit", "duplicate");
      }),
    ).toThrow(/UNIQUE constraint failed/);

    expect(db.getBalance("a")).toBe(0);
    expect(db.getReceipt("key")).toEqual({ request: "create", response: "original" });
    db.transaction(() => db.setBalance("a", 50));
    expect(db.getBalance("a")).toBe(50);
  } finally {
    db.close();
  }
});
