import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import pino from "pino";
import { loadConfig } from "../config/index.js";

const MIGRATIONS_DIR = path.resolve(__dirname, "migrations");

const MIGRATIONS_TABLE = "_migrations";

async function main(): Promise<void> {
  const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });
  const configPath = process.env.CONFIG_PATH ?? "./config/pr-agent.config.yml";

  logger.info({ configPath }, "Loading config");
  const config = loadConfig(configPath);

  const dbConfig = config.database.mysql;
  const pool = await mysql.createPool({
    host: dbConfig.host,
    port: dbConfig.port,
    database: dbConfig.database,
    user: dbConfig.username,
    password: dbConfig.password,
    connectionLimit: 2,
    multipleStatements: true,
  });

  try {
    // Ensure tracking table exists
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
        id         INT PRIMARY KEY AUTO_INCREMENT,
        name       VARCHAR(255) NOT NULL UNIQUE,
        applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    // Read already-applied migrations
    const [appliedRows] = await pool.query(
      `SELECT name FROM ${MIGRATIONS_TABLE} ORDER BY name`,
    );
    const applied = new Set(
      (appliedRows as Array<{ name: string }>).map((r) => r.name),
    );

    // Find .sql files in migrations dir, sorted alphabetically
    if (!fs.existsSync(MIGRATIONS_DIR)) {
      logger.warn({ dir: MIGRATIONS_DIR }, "Migrations directory not found");
      return;
    }

    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    if (files.length === 0) {
      logger.info("No migration files found");
      return;
    }

    let count = 0;

    for (const file of files) {
      if (applied.has(file)) {
        logger.debug({ file }, "Already applied, skipping");
        continue;
      }

      const filePath = path.join(MIGRATIONS_DIR, file);
      const sql = fs.readFileSync(filePath, "utf-8").trim();

      if (!sql) {
        logger.warn({ file }, "Empty migration file, skipping");
        continue;
      }

      logger.info({ file }, "Applying migration");

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query(sql);
        await conn.query(
          `INSERT INTO ${MIGRATIONS_TABLE} (name) VALUES (?)`,
          [file],
        );
        await conn.commit();
        count++;
        logger.info({ file }, "Migration applied successfully");
      } catch (err) {
        await conn.rollback();
        logger.error({ err, file }, "Migration failed — rolled back");
        throw err;
      } finally {
        conn.release();
      }
    }

    if (count === 0) {
      logger.info("All migrations already applied");
    } else {
      logger.info({ count }, "Migrations complete");
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
