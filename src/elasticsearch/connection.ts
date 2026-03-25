import { Client } from "@elastic/elasticsearch";
import type { Logger } from "pino";
import type { AppConfig } from "../types.js";

/**
 * Create and return an Elasticsearch client from config.
 * Validates connectivity with a ping before returning.
 */
export async function createESClient(
  config: AppConfig["database"]["elasticsearch"],
  logger: Logger,
): Promise<Client> {
  const client = new Client({
    node: config.node,
    auth: config.api_key ? { apiKey: config.api_key } : undefined,
  });

  try {
    await client.ping();
    logger.info({ node: config.node }, "Elasticsearch client connected");
  } catch (err) {
    logger.error(
      { err, node: config.node },
      "Elasticsearch connection failed",
    );
    throw new Error(
      `Cannot connect to Elasticsearch at ${config.node}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return client;
}
