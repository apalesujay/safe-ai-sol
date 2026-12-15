import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { type Prisma, PrismaClient } from "../../generated/prisma/client.ts";

export type Transaction = Prisma.TransactionClient;

export class WalletDatabase {
  private readonly client: PrismaClient;

  constructor(path: string) {
    const adapter = new PrismaBetterSqlite3({ url: `file:${path}`, timeout: 5_000 });
    this.client = new PrismaClient({ adapter });
  }

  close() {
    return this.client.$disconnect();
  }

  read<T>(work: (tx: Transaction) => Promise<T>) {
    // The adapter shares a connection. Queue reads with transactions so a
    // balance request cannot observe a debit that is about to roll back.
    return this.client.$transaction(work);
  }

  write<T>(work: (tx: Transaction) => Promise<T>) {
    return this.client.$transaction(async (tx) => {
      // The SQLite adapter starts a deferred transaction. A no-row UPDATE
      // acquires the writer lock before the first receipt or balance lookup.
      await tx.$executeRaw`UPDATE accounts SET balance = balance WHERE 0`;
      return work(tx);
    });
  }
}
