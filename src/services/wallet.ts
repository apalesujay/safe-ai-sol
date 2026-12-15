import { randomUUID } from "node:crypto";
import { WalletDatabase } from "../storage/database.ts";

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

// Receipts persist this tuple as JSON. Keep its field order stable across releases.
type Command =
  | ["create"]
  | ["deposit", id: string, amountPaise: number]
  | ["transfer", from: string, to: string, amountPaise: number];

function validateAmount(amountPaise: number) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 1) {
    throw new WalletError("INVALID_AMOUNT");
  }
}

export class Wallet {
  private readonly db: WalletDatabase;

  constructor(path: string) {
    this.db = new WalletDatabase(path);
  }

  close() {
    this.db.close();
  }

  balance(id: string): Account {
    const balancePaise = this.db.getBalance(id);
    if (balancePaise === undefined) throw new WalletError("ACCOUNT_NOT_FOUND");
    return { id, balancePaise };
  }

  create(key?: string): Account {
    return this.write(key, ["create"], () => {
      const id = randomUUID();
      this.db.createAccount(id);
      return { id, balancePaise: 0 };
    });
  }

  deposit(id: string, amountPaise: number, key?: string): Account {
    validateAmount(amountPaise);
    return this.write(key, ["deposit", id, amountPaise], () => this.credit(id, amountPaise));
  }

  transfer(fromId: string, toId: string, amountPaise: number, key?: string) {
    validateAmount(amountPaise);
    if (fromId === toId) throw new WalletError("SAME_ACCOUNT");

    return this.write(key, ["transfer", fromId, toId, amountPaise], () => {
      const from = this.debit(fromId, amountPaise);
      const to = this.credit(toId, amountPaise);
      return { from, to };
    });
  }

  private debit(id: string, amountPaise: number): Account {
    const { balancePaise } = this.balance(id);
    if (balancePaise < amountPaise) throw new WalletError("INSUFFICIENT_FUNDS");
    return this.setBalance(id, balancePaise - amountPaise);
  }

  private credit(id: string, amountPaise: number): Account {
    const { balancePaise } = this.balance(id);
    // Check the available capacity before addition can lose integer precision.
    if (amountPaise > Number.MAX_SAFE_INTEGER - balancePaise) {
      throw new WalletError("BALANCE_LIMIT");
    }
    return this.setBalance(id, balancePaise + amountPaise);
  }

  private setBalance(id: string, balancePaise: number): Account {
    this.db.setBalance(id, balancePaise);
    return { id, balancePaise };
  }

  // Check the key under the same lock as the balance update so concurrent retries
  // cannot both apply. Any failure rolls back the movement and its receipt.
  private write<T>(key: string | undefined, command: Command, apply: () => T): T {
    return this.db.transaction(() => {
      if (key === undefined) return apply();

      const request = JSON.stringify(command);
      const saved = this.db.getReceipt(key);
      if (saved) {
        if (saved.request !== request) throw new WalletError("IDEMPOTENCY_CONFLICT");
        return JSON.parse(saved.response);
      }

      const result = apply();
      this.db.saveReceipt(key, request, JSON.stringify(result));
      return result;
    });
  }
}
