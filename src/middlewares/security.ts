import { createHash, timingSafeEqual } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export async function registerSecurity(app: FastifyInstance, apiKey: string) {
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
