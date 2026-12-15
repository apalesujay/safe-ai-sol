import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadOrCreateLocalKey } from "../utils/credentials.ts";

export function databasePath(directory = "data") {
  return join(directory, "wallet.sqlite");
}

export function loadConfig(env: NodeJS.ProcessEnv, directory = "data") {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const apiKey = env.WALLET_API_KEY ?? loadOrCreateLocalKey(join(directory, "api-key"));
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(apiKey)) {
    throw new Error("Use a 32–128 character URL-safe API key");
  }
  return { port, apiKey, database: databasePath(directory) };
}
