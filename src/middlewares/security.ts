import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { createSecretVerifier } from "../utils/credentials.ts";

export async function registerSecurity(app: FastifyInstance, apiKey: string) {
  await app.register(rateLimit, { global: false, max: 120, timeWindow: "1 minute" });
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff");
  });

  // Count failed authentication attempts too, before parsing any request body.
  app.addHook("onRequest", app.rateLimit());
  const verifyAuthorization = createSecretVerifier(`Bearer ${apiKey}`);
  app.addHook("onRequest", async (request, reply) => {
    if (!verifyAuthorization(request.headers.authorization ?? "")) {
      return reply.header("WWW-Authenticate", "Bearer").code(401).send({ error: "UNAUTHORIZED" });
    }
  });
}
