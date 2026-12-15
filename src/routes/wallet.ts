import type { FastifyInstance } from "fastify";
import { createWalletController } from "../controllers/wallet.ts";
import type { Wallet } from "../services/wallet.ts";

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

export function registerWalletRoutes(app: FastifyInstance, wallet: Wallet) {
  const controller = createWalletController(wallet);

  app.post("/accounts", controller.createAccount);
  app.get("/accounts/:id/balance", { schema: { params } }, controller.getBalance);
  app.post("/accounts/:id/deposits", { schema: { params, body: depositBody } }, controller.deposit);
  app.post("/transfers", { schema: { body: transferBody } }, controller.transfer);
}
