import "dotenv/config";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { migrationFiles, migrationsFolder } from "../src/migrations.js";

const connectionString = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("A database URL is required for migrations.");
}

const client = new Client({ connectionString });

try {
  await client.connect();
  await client.query("BEGIN");
  // Only one migration command should update the schema at a time.
  await client.query("SELECT pg_advisory_xact_lock(41001)");
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const result = await client.query("SELECT filename FROM schema_migrations");
  const applied = result.rows.map((row) => row.filename);
  const pending = migrationFiles.filter((file) => !applied.includes(file));

  for (const file of pending) {
    console.log("Running", file);
    const sql = await readFile(new URL(file, migrationsFolder), "utf8");
    await client.query(sql);
    await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
  }

  await client.query("COMMIT");
  console.log("Migrations applied:", pending.length);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Migration failed:", error.code || error.name);
  process.exitCode = 1;
} finally {
  await client.end();
}
