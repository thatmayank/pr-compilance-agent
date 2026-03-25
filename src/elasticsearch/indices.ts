import type { Client } from "@elastic/elasticsearch";
import type { Logger } from "pino";
import type { AppConfig } from "../types.js";

/**
 * Index mappings for the three PR compliance indices.
 * Using `as const` for literal inference; the ES SDK accepts this shape.
 */
const INDEX_MAPPINGS = {
  pr_search: {
    mappings: {
      properties: {
        repo_slug: { type: "keyword" },
        author: { type: "keyword" },
        languages: { type: "keyword" },
        files_changed: { type: "keyword" },
        packages: { type: "keyword" },
        title: { type: "text", analyzer: "standard" },
        description: { type: "text", analyzer: "standard" },
        compliance_status: { type: "keyword" },
        merged_at: { type: "date" },
        was_reverted: { type: "boolean" },
      },
    },
  },

  decisions: {
    mappings: {
      properties: {
        decision: { type: "text", analyzer: "standard" },
        context: { type: "text" },
        affected_paths: { type: "keyword" },
        source_pr_id: { type: "keyword" },
        repo_slug: { type: "keyword" },
        created_at: { type: "date" },
      },
    },
  },

  risk_patterns: {
    mappings: {
      properties: {
        repo_slug: { type: "keyword" },
        affected_files: { type: "keyword" },
        change_type: { type: "keyword" },
        risk_description: { type: "text" },
        severity: { type: "keyword" },
        incident_ids: { type: "keyword" },
        occurrence_count: { type: "integer" },
        created_at: { type: "date" },
      },
    },
  },
};

/**
 * Map config key names to our mapping definitions.
 */
const CONFIG_KEY_TO_MAPPING: Record<string, string> = {
  pr_search: "pr_search",
  decisions: "decisions",
  risk_patterns: "risk_patterns",
};

/**
 * Ensure all three indices exist with proper mappings.
 * Handles "index already exists" gracefully — only creates missing indices.
 */
export async function ensureIndices(
  client: Client,
  config: AppConfig["database"]["elasticsearch"],
  logger: Logger,
): Promise<void> {
  const indices = config.indices;

  for (const [configKey, indexName] of Object.entries(indices)) {
    const mappingKey = CONFIG_KEY_TO_MAPPING[configKey];
    if (!mappingKey) {
      logger.warn({ configKey }, "Unknown index config key, skipping");
      continue;
    }

    try {
      const exists = await client.indices.exists({ index: indexName });

      if (exists) {
        logger.debug({ index: indexName }, "Index already exists");
        continue;
      }

      const mapping = INDEX_MAPPINGS[mappingKey as keyof typeof INDEX_MAPPINGS];
      await client.indices.create({
        index: indexName,
        settings: {
          number_of_shards: 1,
          number_of_replicas: 1,
        },
        mappings: mapping.mappings as Record<string, unknown>,
      });

      logger.info({ index: indexName }, "Created ES index");
    } catch (err) {
      // Handle race condition where another instance creates the index
      // between our exists check and create call
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("resource_already_exists_exception")) {
        logger.debug({ index: indexName }, "Index created by another instance");
        continue;
      }

      logger.warn(
        { err, index: indexName },
        "Failed to create ES index (non-fatal)",
      );
    }
  }
}
