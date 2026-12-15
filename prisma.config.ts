import { defineConfig } from "prisma/config";

import { databasePath } from "./src/config/config.ts";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: `file:${databasePath()}` },
});
