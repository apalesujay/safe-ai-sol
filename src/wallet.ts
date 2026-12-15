import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

type Failure =
  | "INVALID_AMOUNT"
  | "SAME_ACCOUNT"
  | "ACCOUNT_NOT_FOUND"
  | "INSUFFICIENT_FUNDS"
  | "BALANCE_LIMIT"
  | "IDEMPOTENCY_CONFLICT";

export class WalletError extends Error {
  readonly code: Failure;

  constructor(code: Failure) {
    super(code);
    this.code = code;
  }
}

type Account = { id: string; balancePaise: number };

function validateAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 1) throw new WalletError("INVALID_AMOUNT");
}

export class Wallet {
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

  balance(id: string): Account {
    const row = this.db.prepare("SELECT balance FROM accounts WHERE id = ?").get(id);
    if (!row) throw new WalletError("ACCOUNT_NOT_FOUND");
    return { id, balancePaise: Number(row.balance) };
  }

  create(key?: string): Account {
    return this.write(key, ["create"], () => {
      const id = randomUUID();
      this.db.prepare("INSERT INTO accounts (id) VALUES (?)").run(id);
      return { id, balancePaise: 0 };
    });
  }

  deposit(id: string, amount: number, key?: string): Account {
    validateAmount(amount);
    return this.write(key, ["deposit", id, amount], () => this.credit(id, amount));
  }

  transfer(from: string, to: string, amount: number, key?: string) {
    validateAmount(amount);
    if (from === to) throw new WalletError("SAME_ACCOUNT");

    return this.write(key, ["transfer", from, to, amount], () => {
      const sender = this.balance(from);
      if (sender.balancePaise < amount) throw new WalletError("INSUFFICIENT_FUNDS");
      const debit = this.setBalance(from, sender.balancePaise - amount);
      const credit = this.credit(to, amount);
      return { from: debit, to: credit };
    });
  }

  private credit(id: string, amount: number) {
    const { balancePaise } = this.balance(id);
    if (amount > Number.MAX_SAFE_INTEGER - balancePaise) throw new WalletError("BALANCE_LIMIT");
    return this.setBalance(id, balancePaise + amount);
  }

  private setBalance(id: string, balancePaise: number): Account {
    this.db.prepare("UPDATE accounts SET balance = ? WHERE id = ?").run(balancePaise, id);
    return { id, balancePaise };
  }

  // Take the writer lock before reading either the receipt or the balances.
  // The receipt and the money movement must survive a crash together.
  private write<T>(key: string | undefined, command: (string | number)[], apply: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const request = JSON.stringify(command);
      const saved =
        key === undefined
          ? undefined
          : this.db.prepare("SELECT request, response FROM receipts WHERE key = ?").get(key);
      let result: T;
      if (saved) {
        if (saved.request !== request) throw new WalletError("IDEMPOTENCY_CONFLICT");
        result = JSON.parse(String(saved.response));
      } else {
        result = apply();
        if (key !== undefined) {
          this.db
            .prepare("INSERT INTO receipts (key, request, response) VALUES (?, ?, ?)")
            .run(key, request, JSON.stringify(result));
        }
      }
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
