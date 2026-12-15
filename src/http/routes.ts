import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Wallet } from "../services/wallet.ts";
import { InvalidRequest } from "./errors.ts";

type AccountParams = { id: string };
type Deposit = { amountPaise: number };
type Transfer = Deposit & { fromAccountId: string; toAccountId: string };

function requiredFields(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const accountId = { type: "string", format: "uuid" };
const amountPaise = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const params = requiredFields({ id: accountId });
const depositBody = requiredFields({ amountPaise });
const transferBody = requiredFields({
  fromAccountId: accountId,
  toAccountId: accountId,
  amountPaise,
});

function idempotencyKey(request: FastifyRequest) {
  const key = request.headers["idempotency-key"];
  if (key === undefined) return undefined;
  if (typeof key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) throw new InvalidRequest();
  return key;
}

function isEmptyObject(body: unknown) {
  return (
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).length === 0
  );
}

export function registerWalletRoutes(app: FastifyInstance, wallet: Wallet) {
  app.post("/accounts", async (request, reply) => {
    if (request.body !== undefined && !isEmptyObject(request.body)) throw new InvalidRequest();
    return reply.code(201).send(wallet.create(idempotencyKey(request)));
  });

  app.get<{ Params: AccountParams }>(
    "/accounts/:id/balance",
    { schema: { params } },
    async (request) => wallet.balance(request.params.id),
  );

  app.post<{ Params: AccountParams; Body: Deposit }>(
    "/accounts/:id/deposits",
    { schema: { params, body: depositBody } },
    async (request) =>
      wallet.deposit(request.params.id, request.body.amountPaise, idempotencyKey(request)),
  );

  app.post<{ Body: Transfer }>(
    "/transfers",
    { schema: { body: transferBody } },
    async (request) => {
      const { fromAccountId, toAccountId, amountPaise } = request.body;
      return wallet.transfer(fromAccountId, toAccountId, amountPaise, idempotencyKey(request));
    },
  );
}
