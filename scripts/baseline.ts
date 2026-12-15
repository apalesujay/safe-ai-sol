import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { databasePath } from "../src/config/config.ts";

function normalize(sql: string) {
  return sql.trim().replace(/\s+/g, " ");
}

// Only adopt the original wallet schema. Leave new and already managed
// databases to migrate deploy, which also rejects unrelated non-empty files.
function isLegacyWallet(path: string) {
  if (!existsSync(path)) return false;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = db
      .prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name")
      .all();
    const expected = readFileSync(
      new URL("../prisma/migrations/0_init/migration.sql", import.meta.url),
      "utf8",
    );
    const schema = tables.map(({ sql }) => String(sql)).join("; ");
    return normalize(schema) === normalize(expected).replace(/;$/, "");
  } finally {
    db.close();
  }
}

mkdirSync("data", { recursive: true, mode: 0o700 });
if (isLegacyWallet(databasePath())) {
  execSync("prisma migrate resolve --applied 0_init", {
    stdio: "inherit",
  });
}
