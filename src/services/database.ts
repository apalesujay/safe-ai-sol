import { DatabaseSync, type SQLTagStore } from "node:sqlite";

export class WalletDatabase {
  private readonly db: DatabaseSync;
  private readonly sql: SQLTagStore;

  constructor(path: string) {
    this.db = new DatabaseSync(path, { timeout: 5_000 });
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

    // Each tagged query reuses a prepared statement and binds its values as parameters.
    this.sql = this.db.createTagStore();
  }

  close() {
    this.db.close();
  }

  // BEGIN IMMEDIATE acquires the writer lock before any balance reads.
  // The callback must be synchronous because COMMIT follows its return.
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
    this.sql.run`INSERT INTO accounts (id) VALUES (${id})`;
  }

  getBalance(id: string): number | undefined {
    const row = this.sql.get`SELECT balance FROM accounts WHERE id = ${id}`;
    return row && Number(row.balance);
  }

  setBalance(id: string, balancePaise: number) {
    this.sql.run`UPDATE accounts SET balance = ${balancePaise} WHERE id = ${id}`;
  }

  getReceipt(key: string) {
    const row = this.sql.get`SELECT request, response FROM receipts WHERE key = ${key}`;
    if (!row) return undefined;
    return { request: String(row.request), response: String(row.response) };
  }

  saveReceipt(key: string, request: string, response: string) {
    this.sql.run`
      INSERT INTO receipts (key, request, response)
      VALUES (${key}, ${request}, ${response})
    `;
  }
}
