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

function validateAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 1) throw new WalletError("INVALID_AMOUNT");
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
    this.db.setBalance(id, balancePaise);
    return { id, balancePaise };
  }

  // The receipt and the money movement must survive a crash together.
  private write<T>(key: string | undefined, command: (string | number)[], apply: () => T): T {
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
