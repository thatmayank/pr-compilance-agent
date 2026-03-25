import mysql from "mysql2/promise";
import type { Pool } from "mysql2/promise";
import type { Logger } from "pino";
import type { AppConfig } from "../types.js";

/**
 * Create a MySQL connection pool from config.
 * Validates connectivity with a test query before returning.
 */
export async function createMySQLPool(
  config: AppConfig["database"]["mysql"],
  logger: Logger,
): Promise<Pool> {
  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.username,
    password: config.password,
    connectionLimit: config.pool_size,
    waitForConnections: true,
    // Prevent stale connections in long-running process
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
  });

  // Verify connectivity
  try {
    const conn = await pool.getConnection();
    await conn.ping();
    conn.release();
    logger.info(
      { host: config.host, port: config.port, database: config.database },
      "MySQL pool created and verified",
    );
  } catch (err) {
    logger.error(
      { err, host: config.host, port: config.port },
      "MySQL connection failed",
    );
    throw new Error(
      `Cannot connect to MySQL at ${config.host}:${config.port}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return pool;
}
