import type { FastifyInstance, FastifyRequest } from "fastify";
import { InvalidRequest } from "./errors.ts";

function parseField(key: string, value: unknown, context?: { source?: string }) {
  if (key === "__proto__" || key === "constructor") throw new InvalidRequest();

  // All numeric fields are paise. Check the original token because JSON.parse
  // rounds values such as 1.0000000000000001 to 1 before schema validation.
  if (typeof value === "number" && !/^\d+$/.test(context?.source ?? "")) {
    throw new InvalidRequest();
  }
  return value;
}

export function registerJsonParser(app: FastifyInstance) {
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
