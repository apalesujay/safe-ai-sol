import { DatabaseSync } from "node:sqlite";

export class WalletDatabase {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path, { timeout: 5000 });
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        balance INTEGER NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER})
      ) STRICT;

      CREATE TABLE IF NOT EXISTS receipts (
        key TEXT PRIMARY KEY,
        request TEXT NOT NULL,
        response TEXT NOT NULL
      ) STRICT;
    `);
  }

  close() {
    this.db.close();
  }

  // Lock before reading receipts or balances. Keep the whole callback synchronous.
  transaction<T>(apply: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = apply();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  createAccount(id: string) {
    this.db.prepare("INSERT INTO accounts (id) VALUES (?)").run(id);
  }

  getBalance(id: string): number | undefined {
    const row = this.db.prepare("SELECT balance FROM accounts WHERE id = ?").get(id);
    return row && Number(row.balance);
  }

  setBalance(id: string, balancePaise: number) {
    this.db.prepare("UPDATE accounts SET balance = ? WHERE id = ?").run(balancePaise, id);
  }

  getReceipt(key: string) {
    const row = this.db.prepare("SELECT request, response FROM receipts WHERE key = ?").get(key);
    if (!row) return undefined;
    return { request: String(row.request), response: String(row.response) };
  }

  saveReceipt(key: string, request: string, response: string) {
    this.db
      .prepare("INSERT INTO receipts (key, request, response) VALUES (?, ?, ?)")
      .run(key, request, response);
  }
}
