import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Use the checked-in migrations so temporary files have the same constraints as the app.
const migrations = new URL("../../prisma/migrations/", import.meta.url);
const sql = readdirSync(migrations, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
  .map((name) => readFileSync(new URL(`${name}/migration.sql`, migrations), "utf8"))
  .join("\n");

export function testDatabase() {
  const directory = mkdtempSync(join(tmpdir(), "wallet-test-"));
  const path = join(directory, "test.sqlite");
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
  return { path, remove: () => rmSync(directory, { recursive: true, force: true }) };
}
