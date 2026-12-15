import type { FastifyReply, FastifyRequest } from "fastify";
import { InvalidRequest } from "../middlewares/errors.ts";
import type { Wallet } from "../services/wallet.ts";

type AccountParams = { id: string };
type Deposit = { amountPaise: number };
type Transfer = Deposit & { fromAccountId: string; toAccountId: string };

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

export function createWalletController(wallet: Wallet) {
  return {
    async createAccount(request: FastifyRequest, reply: FastifyReply) {
      if (request.body !== undefined && !isEmptyObject(request.body)) throw new InvalidRequest();
      return reply.code(201).send(wallet.create(idempotencyKey(request)));
    },

    async getBalance(request: FastifyRequest<{ Params: AccountParams }>) {
      return wallet.balance(request.params.id);
    },

    async deposit(request: FastifyRequest<{ Params: AccountParams; Body: Deposit }>) {
      return wallet.deposit(request.params.id, request.body.amountPaise, idempotencyKey(request));
    },

    async transfer(request: FastifyRequest<{ Body: Transfer }>) {
      const { fromAccountId, toAccountId, amountPaise } = request.body;
      return wallet.transfer(fromAccountId, toAccountId, amountPaise, idempotencyKey(request));
    },
  };
}
