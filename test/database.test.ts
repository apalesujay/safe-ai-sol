import assert from "node:assert/strict";
import { test } from "node:test";
import { WalletDatabase } from "../src/storage/database.ts";

test("a failed receipt insert rolls back the balance and releases the transaction", (t) => {
  const db = new WalletDatabase(":memory:");
  t.after(() => db.close());
  db.transaction(() => {
    db.createAccount("a");
    db.saveReceipt("key", "create", "original");
  });

  assert.throws(
    () =>
      db.transaction(() => {
        db.setBalance("a", 100);
        db.saveReceipt("key", "deposit", "duplicate");
      }),
    /UNIQUE constraint failed/,
  );

  assert.equal(db.getBalance("a"), 0);
  assert.deepEqual(db.getReceipt("key"), { request: "create", response: "original" });
  db.transaction(() => db.setBalance("a", 50));
  assert.equal(db.getBalance("a"), 50);
});
