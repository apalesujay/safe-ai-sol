import type { FastifyInstance, FastifyRequest } from "fastify";
import { parseIntegerJson } from "../utils/json.ts";
import { InvalidRequest } from "./errors.ts";

export function registerJsonParser(app: FastifyInstance) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    async (_req: FastifyRequest, raw: string) => {
      try {
        return parseIntegerJson(raw);
      } catch {
        throw new InvalidRequest();
      }
    },
  );
}
