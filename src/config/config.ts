import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function localKey(directory: string): string {
  const path = join(directory, "api-key");
  try {
    writeFileSync(path, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (
      typeof error !== "object" ||
      error === null ||
      !("code" in error) ||
      error.code !== "EEXIST"
    ) {
      throw error;
    }
  }
  return readFileSync(path, "utf8").trim();
}

export function loadConfig(env: NodeJS.ProcessEnv, directory = "data") {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const apiKey = env.WALLET_API_KEY ?? localKey(directory);
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(apiKey)) {
    throw new Error("Use a 32–128 character URL-safe API key");
  }
  return { port, apiKey, database: join(directory, "wallet.sqlite") };
}
