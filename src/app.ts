import Fastify from "fastify";
import { registerErrorHandlers } from "./middlewares/errors.ts";
import { registerJsonParser } from "./middlewares/json.ts";
import { registerSecurity } from "./middlewares/security.ts";
import { registerWalletRoutes } from "./routes/wallet.ts";
import { Wallet } from "./services/wallet.ts";

type ApiConfig = { apiKey: string; database: string };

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
