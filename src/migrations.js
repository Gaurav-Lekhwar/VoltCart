import { readdirSync } from "node:fs";

export const migrationsFolder = new URL("../migrations/", import.meta.url);
export const migrationFiles = readdirSync(migrationsFolder)
  .filter((file) => /^\d{3}_.*\.sql$/.test(file))
  .sort();

if (migrationFiles.length === 0) {
  throw new Error("No SQL migration files found.");
}
