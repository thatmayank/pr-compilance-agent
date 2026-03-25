import Fastify from "fastify";
import cors from "@fastify/cors";
import Anthropic from "@anthropic-ai/sdk";
import pino from "pino";

import { loadConfig } from "./config/index.js";
import type { SharedContext } from "./types.js";

// Integration clients
import { BitbucketClientImpl } from "./integrations/bitbucket/client.js";
import { JiraClientImpl } from "./integrations/jira/client.js";
import { DatadogClientImpl } from "./integrations/datadog/client.js";
import { DevtronClientImpl } from "./integrations/devtron/client.js";
import { SlackClientImpl } from "./integrations/slack/client.js";

// Database & search
import { createMySQLPool } from "./database/connection.js";
import { createESClient } from "./elasticsearch/connection.js";
import { ensureIndices } from "./elasticsearch/indices.js";

// Routes
import { healthRoutes } from "./routes/health.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { apiRoutes } from "./routes/api.js";

// Queue & scheduler
import { setupQueues } from "./queue/setup.js";
import { setupScheduler } from "./scheduler/index.js";

async function main(): Promise<void> {
  // ===========================================================================
  // 1. Create logger
  // ===========================================================================

  const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });

  // ===========================================================================
  // 2. Load config
  // ===========================================================================

  const configPath =
    process.env.CONFIG_PATH ?? "./config/pr-agent.config.yml";
  logger.info({ configPath }, "Loading config");

  const config = loadConfig(configPath);

  // ===========================================================================
  // 3. Initialize integration clients (one instance each)
  // ===========================================================================

  const bitbucket = new BitbucketClientImpl(
    config.integrations.bitbucket,
    logger,
  );
  const jira = new JiraClientImpl(config.integrations.jira, logger);
  const datadog = new DatadogClientImpl(config.integrations.datadog, logger);
  const devtron = new DevtronClientImpl(config.integrations.devtron, logger);
  const slack = new SlackClientImpl(config.integrations.slack, logger);
  const claude = new Anthropic({ apiKey: config.integrations.claude.api_key });

  // ===========================================================================
  // 4. Initialize data stores
  // ===========================================================================

  const db = await createMySQLPool(config.database.mysql, logger);
  const es = await createESClient(config.database.elasticsearch, logger);

  // ===========================================================================
  // 5. Build shared context
  // ===========================================================================

  const ctx: SharedContext = {
    config,
    bitbucket,
    jira,
    datadog,
    devtron,
    claude,
    slack,
    db,
    es,
    logger,
  };

  // ===========================================================================
  // 6. Create Fastify app
  // ===========================================================================

  const app = Fastify({
    logger: {
      level: config.service.log_level,
    },
  });

  await app.register(cors, { origin: true });

  // Decorate with shared context so routes can access it
  app.decorate("ctx", ctx);
  app.decorate("config", config);

  // ===========================================================================
  // 7. Setup BullMQ queues and workers
  // ===========================================================================

  const queues = setupQueues(ctx, config.database.redis);
  logger.info("Job queues initialized");

  // ===========================================================================
  // 8. Register routes
  // ===========================================================================

  await app.register(healthRoutes);
  await app.register(webhookRoutes(queues));
  await app.register(apiRoutes);

  // ===========================================================================
  // 9. Setup scheduler
  // ===========================================================================

  setupScheduler(ctx);

  // ===========================================================================
  // 10. Ensure Elasticsearch indices exist
  // ===========================================================================

  try {
    await ensureIndices(es, config.database.elasticsearch, logger);
  } catch (err) {
    logger.warn({ err }, "ES index setup failed (non-fatal)");
  }

  // ===========================================================================
  // 11. Start listening
  // ===========================================================================

  await app.listen({
    port: config.service.port,
    host: config.service.host,
  });

  logger.info(
    {
      port: config.service.port,
      environment: config.service.environment,
      workspace: config.integrations.bitbucket.workspace,
      learning: config.learning.enabled,
    },
    "PR Compliance Agent started",
  );
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
