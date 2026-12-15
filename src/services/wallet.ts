import { randomUUID } from "node:crypto";
import { type Transaction, WalletDatabase } from "./database.ts";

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

async function readAccount(tx: Transaction, id: string): Promise<Account> {
  const account = await tx.account.findUnique({ where: { id } });
  if (!account) throw new WalletError("ACCOUNT_NOT_FOUND");
  // SQLite constrains balances to the safe integer range of the JSON API.
  return { id, balancePaise: Number(account.balancePaise) };
}

async function changeBalance(tx: Transaction, id: string, delta: number): Promise<Account> {
  const { balancePaise } = await readAccount(tx, id);
  const next = balancePaise + delta;
  if (next < 0) throw new WalletError("INSUFFICIENT_FUNDS");
  if (!Number.isSafeInteger(next)) throw new WalletError("BALANCE_LIMIT");
  await tx.account.update({ where: { id }, data: { balancePaise: BigInt(next) } });
  return { id, balancePaise: next };
}

export class Wallet {
  private readonly db: WalletDatabase;

  constructor(path: string) {
    this.db = new WalletDatabase(path);
  }

  close() {
    return this.db.close();
  }

  balance(id: string) {
    return this.db.read((tx) => readAccount(tx, id));
  }

  create(key?: string): Promise<Account> {
    return this.write(key, ["create"], async (tx) => {
      const id = randomUUID();
      await tx.account.create({ data: { id } });
      return { id, balancePaise: 0 };
    });
  }

  async deposit(id: string, amountPaise: number, key?: string) {
    validateAmount(amountPaise);
    return this.write(key, ["deposit", id, amountPaise], (tx) =>
      changeBalance(tx, id, amountPaise),
    );
  }

  async transfer(fromId: string, toId: string, amountPaise: number, key?: string) {
    validateAmount(amountPaise);
    if (fromId === toId) throw new WalletError("SAME_ACCOUNT");

    return this.write(key, ["transfer", fromId, toId, amountPaise], async (tx) => {
      const from = await changeBalance(tx, fromId, -amountPaise);
      const to = await changeBalance(tx, toId, amountPaise);
      return { from, to };
    });
  }

  // A failed operation rolls back both balance updates and the retry receipt.
  private write<T>(
    key: string | undefined,
    command: Command,
    apply: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    return this.db.write(async (tx) => {
      if (key === undefined) return apply(tx);

      const request = JSON.stringify(command);
      const saved = await tx.receipt.findUnique({ where: { key } });
      if (saved) {
        if (saved.request !== request) throw new WalletError("IDEMPOTENCY_CONFLICT");
        return JSON.parse(saved.response);
      }

      const result = await apply(tx);
      await tx.receipt.create({ data: { key, request, response: JSON.stringify(result) } });
      return result;
    });
  }
}
