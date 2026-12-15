import type { FastifyInstance } from "fastify";
import { WalletError } from "../services/wallet.ts";

export class InvalidRequest extends Error {
  readonly statusCode = 400;
}

const walletStatus = {
  INVALID_AMOUNT: 400,
  SAME_ACCOUNT: 400,
  ACCOUNT_NOT_FOUND: 404,
  INSUFFICIENT_FUNDS: 409,
  BALANCE_LIMIT: 409,
  IDEMPOTENCY_CONFLICT: 409,
} satisfies Record<WalletError["code"], number>;

const clientErrors: Record<number, string> = {
  413: "BODY_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  429: "RATE_LIMITED",
};

export function registerErrorHandlers(app: FastifyInstance) {
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "NOT_FOUND" }));

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof WalletError) {
      return reply.code(walletStatus[error.code]).send({ error: error.code });
    }

    if (error instanceof Error && "statusCode" in error) {
      const status = error.statusCode;
      if (typeof status === "number" && status >= 400 && status < 500) {
        return reply.code(status).send({ error: clientErrors[status] ?? "INVALID_REQUEST" });
      }
    }

    // Avoid logging request data or SQLite error details that could contain secrets.
    const name = error instanceof Error ? error.name : "Unknown";
    console.error("Wallet request failed", request.id, name);
    return reply.code(500).send({ error: "INTERNAL_ERROR" });
  });
}
