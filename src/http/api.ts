import { createHash, timingSafeEqual } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyRequest } from "fastify";
import { Wallet, WalletError } from "../services/wallet.ts";

const statusByError = {
  INVALID_AMOUNT: 400,
  SAME_ACCOUNT: 400,
  ACCOUNT_NOT_FOUND: 404,
  INSUFFICIENT_FUNDS: 409,
  BALANCE_LIMIT: 409,
  IDEMPOTENCY_CONFLICT: 409,
} satisfies Record<WalletError["code"], number>;

const accountId = { type: "string", format: "uuid" };
const amountPaise = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };

function fields(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

class InvalidRequest extends Error {
  readonly statusCode = 400;
}

function requestKey(request: FastifyRequest) {
  const key = request.headers["idempotency-key"];
  if (key === undefined) return undefined;
  if (typeof key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) throw new InvalidRequest();
  return key;
}

// JSON.parse can round 1.0000000000000001 to 1 before schema validation.
// Check numeric tokens in the original JSON, where the only number is paise.
function parseField(key: string, value: unknown, context?: { source?: string }) {
  if (key === "__proto__" || key === "constructor") throw new InvalidRequest();
  if (typeof value === "number" && !/^\d+$/.test(context?.source ?? "")) {
    throw new InvalidRequest();
  }
  return value;
}

type AccountParams = { id: string };
type Deposit = { amountPaise: number };
type Transfer = Deposit & { fromAccountId: string; toAccountId: string };

export async function buildApp(config: { apiKey: string; database: string }) {
  const app = Fastify({
    bodyLimit: 4096,
    requestTimeout: 10000,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  const wallet = new Wallet(config.database);
  app.addHook("onClose", async () => wallet.close());

  await app.register(rateLimit, { global: false, max: 120, timeWindow: "1 minute" });
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff");
  });
  app.addHook("onRequest", app.rateLimit());
  const expected = digest(`Bearer ${config.apiKey}`);
  app.addHook("onRequest", async (request, reply) => {
    if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) {
      return reply.header("WWW-Authenticate", "Bearer").code(401).send({ error: "UNAUTHORIZED" });
    }
  });

  app.removeAllContentTypeParsers();
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, raw, done) => {
    let body: unknown;
    try {
      body = JSON.parse(raw.toString(), parseField);
    } catch {
      return done(new InvalidRequest());
    }
    done(null, body);
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof WalletError) {
      return reply.code(statusByError[error.code]).send({ error: error.code });
    }
    const status =
      error instanceof Error && "statusCode" in error && typeof error.statusCode === "number"
        ? error.statusCode
        : 500;
    if (status >= 400 && status < 500) {
      const codes: Record<number, string> = {
        413: "BODY_TOO_LARGE",
        415: "UNSUPPORTED_MEDIA_TYPE",
        429: "RATE_LIMITED",
      };
      return reply.code(status).send({ error: codes[status] ?? "INVALID_REQUEST" });
    }
    console.error(
      "Wallet request failed",
      request.id,
      error instanceof Error ? error.name : "Unknown",
    );
    return reply.code(500).send({ error: "INTERNAL_ERROR" });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "NOT_FOUND" }));

  app.post("/accounts", async (request, reply) => {
    const body = request.body;
    if (
      body !== undefined &&
      (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0)
    ) {
      throw new InvalidRequest();
    }
    return reply.code(201).send(wallet.create(requestKey(request)));
  });

  const params = fields({ id: accountId });
  app.get<{ Params: AccountParams }>(
    "/accounts/:id/balance",
    { schema: { params } },
    async (request) => wallet.balance(request.params.id),
  );

  app.post<{ Params: AccountParams; Body: Deposit }>(
    "/accounts/:id/deposits",
    { schema: { params, body: fields({ amountPaise }) } },
    async (request) =>
      wallet.deposit(request.params.id, request.body.amountPaise, requestKey(request)),
  );

  app.post<{ Body: Transfer }>(
    "/transfers",
    { schema: { body: fields({ fromAccountId: accountId, toAccountId: accountId, amountPaise }) } },
    async (request) => {
      const { fromAccountId, toAccountId, amountPaise } = request.body;
      return wallet.transfer(fromAccountId, toAccountId, amountPaise, requestKey(request));
    },
  );

  return app;
}
