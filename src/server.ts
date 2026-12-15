import { loadConfig } from "./config/config.ts";
import { buildApp } from "./http/api.ts";

const config = loadConfig(process.env);
const app = await buildApp(config);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
  });
}

try {
  const url = await app.listen({ host: "127.0.0.1", port: config.port });
  console.log(`Wallet listening at ${url}`);
  if (!process.env.WALLET_API_KEY) console.log("Use the bearer key in data/api-key.");
} catch (error) {
  await app.close();
  throw error;
}
