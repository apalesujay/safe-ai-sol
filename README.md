# Wallet API

A small Node.js and TypeScript API for moving integer paise between accounts. Fastify handles HTTP. Prisma ORM stores balances and retry receipts together in SQLite.

## Run locally

Use Node.js 24.14+ and npm. From a fresh checkout, run this in the repository root.

```sh
npm ci && npm start
```

Installation generates the Prisma client from [schema.prisma](prisma/schema.prisma). Startup applies pending [migrations](prisma/migrations) before listening for requests. Use the full npm install including development dependencies for the Prisma CLI.

The server listens on `http://127.0.0.1:3000`. It creates `data/wallet.sqlite` and a random bearer key in `data/api-key`. Both stay out of Git. Node 24 may print an experimental warning for its built-in SQLite module.

In a second terminal in the same directory, try the [example client](examples/transfer.ts).

```sh
npm run demo
```

Each run creates two accounts, deposits 500 paise, transfers 125 and retries the transfer with the same key. It then tries to send 376 from the remaining 375. The API returns `409 INSUFFICIENT_FUNDS`. The client checks both balances still add up to 500.

## Database setup

The original SQLite wallet upgrades automatically. The [baseline script](scripts/baseline.ts) recognizes the original tables before recording the initial migration. The next migration copies existing accounts into a table with a `BIGINT` balance, checks the integer type and range, and preserves all retry receipts. Back up an existing database before upgrading.

- `npm run db:generate` refreshes the local client after schema changes.
- `npm run db:migrate` applies pending migrations without starting the server.
- `npx prisma migrate status` checks the migration history.

## HTTP contract

Send `Authorization: Bearer <key>` on every request and `Content-Type: application/json` for JSON bodies. To create an account with the default local key, run

```sh
curl -i -X POST http://127.0.0.1:3000/accounts \
  -H "Authorization: Bearer $(cat data/api-key)"
```

| Method and path               | Body                                                              | Success                                        |
| ----------------------------- | ----------------------------------------------------------------- | ---------------------------------------------- |
| `POST /accounts`              | Empty or `{}`                                                     | `201` with a new account at zero               |
| `GET /accounts/:id/balance`   | None                                                              | `200` with the current account                 |
| `POST /accounts/:id/deposits` | `{"amountPaise":500}`                                             | `200` with the updated account                 |
| `POST /transfers`             | `{"fromAccountId":"<id>","toAccountId":"<id>","amountPaise":125}` | `200` with both accounts under `from` and `to` |

An account looks like `{"id":"<uuid>","balancePaise":375}`. Use the IDs returned by account creation. Amounts must be positive JSON integers written in digits, without quotes, fractions or exponents. Amounts and balances are capped at 9,007,199,254,740,991 paise so JavaScript can represent them exactly.

**Retries.** All POST routes accept an optional `Idempotency-Key` header. Use a new UUID per operation. The key may contain 1–128 letters, digits or `._:-`. Reusing a key with the same operation and inputs returns the original successful response, even after a restart. A different operation or amount returns `409 IDEMPOTENCY_CONFLICT`. Only successes reserve keys. Receipts are retained indefinitely in this exercise.

**Errors.** Responses use a stable shape such as `{"error":"INSUFFICIENT_FUNDS"}`. Invalid input and self-transfers return 400, invalid credentials 401, unknown accounts 404, and insufficient funds or balance overflow 409. Requests over 4 KiB return 413, unsupported content types 415 and excess requests 429.

## Correctness and checks

[server.ts](src/server.ts) starts the application built by [app.ts](src/app.ts). [Middleware](src/middlewares) handles authentication, rate limiting, JSON parsing and errors. The [routes](src/routes/wallet.ts) define request schemas, and the [controller](src/controllers/wallet.ts) passes validated inputs to the wallet.

The [wallet](src/services/wallet.ts) enforces transfer rules and handles retries. The [database module](src/services/database.ts) creates Prisma Client with the SQLite adapter. The wallet uses Prisma's `Account` and `Receipt` models for all reads and writes. Balances use `BigInt` in Prisma and convert to safe integers at the API boundary.

The adapter begins a deferred transaction. Each write starts with a fixed SQL update that matches no rows. This acquires SQLite's writer lock before checking the retry key or reading balances. A failed credit rolls back the debit, and a failed receipt insert rolls back the entire operation. A database constraint also prevents negative balances.

```sh
npm run check
```

This runs Biome formatting checks, linting, strict TypeScript checks and all Jest suites. Use `npm run format` to apply formatting. Tests use isolated databases.

- `npm test` runs all Jest suites. Use `npm test -- test/wallet.test.ts` for the wallet suite alone.
- `npm test -- --coverage` reports coverage for all files under `src/`.
- `npm test -- --watch` reruns affected tests during development.

Jest uses Node's TypeScript support and the VM modules flag for ES modules. Node may print an experimental warning during tests.

- [HTTP tests](test/api.test.ts) cover successful and refused transfers, validation, authentication and rate limiting.
- [Database tests](test/database.test.ts) check balance constraints and rollback after a failed receipt insert.
- [Wallet tests](test/wallet.test.ts) cover rollback, reopening the database and contention. Four workers on separate SQLite connections retry one shared transfer, then attempt 80 more transfers against 50 remaining paise. Exactly 50 succeed.
- [Configuration tests](test/config.test.ts) check key generation, reuse and invalid settings.
- [Utility tests](test/utils.test.ts) cover credential comparison, JSON parsing and schema helpers in [src/utils](src/utils).

## Scope and next change

This service trusts one local client. Anyone with the key can manage every account. It binds only to loopback and limits each IP to 120 requests per minute. Set `PORT` or `WALLET_API_KEY` (32–128 URL-safe letters, digits, underscores or hyphens) in both terminals to override the defaults. Synchronous SQLite serializes writes and can block the event loop under contention.

My next change would be an append-only double-entry ledger. Recording paired entries in each transfer transaction would let an operator reconstruct a disputed balance and reconcile it against the stored total.

## A retry idea for Assure

[frty2](https://frty2.ai/) describes inspection calls that can resume after a disconnect. Suppose a photo reaches the server, but the phone loses the acknowledgement. Give each capture a client-generated ID scoped to the inspection and checklist item. On reconnect, resending the same ID and photo digest would return the existing evidence receipt. A different digest under the same ID would flag a conflict. A deliberate retake gets a fresh ID so a reviewer can see both attempts.
