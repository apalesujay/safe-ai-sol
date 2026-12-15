import { createHash, timingSafeEqual } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { Wallet } from "../services/wallet.ts";
import { InvalidRequest, registerErrorHandlers } from "./errors.ts";
import { registerWalletRoutes } from "./routes.ts";

type ApiConfig = { apiKey: string; database: string };

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

async function registerSecurity(app: FastifyInstance, apiKey: string) {
  await app.register(rateLimit, { global: false, max: 120, timeWindow: "1 minute" });
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff");
  });

  // Count failed authentication attempts too, before parsing any request body.
  app.addHook("onRequest", app.rateLimit());
  const expected = digest(`Bearer ${apiKey}`);
  app.addHook("onRequest", async (request, reply) => {
    // Fixed-size digests let timingSafeEqual handle credentials of any length.
    const supplied = digest(request.headers.authorization ?? "");
    if (!timingSafeEqual(supplied, expected)) {
      return reply.header("WWW-Authenticate", "Bearer").code(401).send({ error: "UNAUTHORIZED" });
    }
  });
}

function parseField(key: string, value: unknown, context?: { source?: string }) {
  if (key === "__proto__" || key === "constructor") throw new InvalidRequest();

  // All numeric fields are paise. Check the original token because JSON.parse
  // rounds values such as 1.0000000000000001 to 1 before schema validation.
  if (typeof value === "number" && !/^\d+$/.test(context?.source ?? "")) {
    throw new InvalidRequest();
  }
  return value;
}

function registerJsonParser(app: FastifyInstance) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    async (_req: FastifyRequest, raw: string) => {
      try {
        return JSON.parse(raw, parseField);
      } catch {
        throw new InvalidRequest();
      }
    },
  );
}

export async function buildApp(config: ApiConfig) {
  const app = Fastify({
    bodyLimit: 4 * 1024,
    requestTimeout: 10_000,
    // Reject unexpected fields and numeric strings instead of rewriting client input.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });

  await registerSecurity(app, config.apiKey);
  registerJsonParser(app);
  registerErrorHandlers(app);

  const wallet = new Wallet(config.database);
  app.addHook("onClose", async () => wallet.close());
  registerWalletRoutes(app, wallet);
  return app;
}
