import { Queue, Worker } from "bullmq";
import type { Job, ConnectionOptions } from "bullmq";
import IORedis from "ioredis";
import type { AppConfig, SharedContext } from "../types.js";
import { QUEUE_NAMES } from "./jobs.js";
import type {
  PRAuthorJobData,
  CIGateJobData,
  AuditJobData,
  LearningJobData,
} from "./jobs.js";

// =============================================================================
// Queue configuration
// =============================================================================

const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 2000 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};

const CONCURRENCY = {
  [QUEUE_NAMES.PR_AUTHOR]: 5,
  [QUEUE_NAMES.CI_GATE]: 5,
  [QUEUE_NAMES.AUDIT]: 3,
  [QUEUE_NAMES.LEARNING]: 2,
} as const;

// =============================================================================
// Return type
// =============================================================================

export interface QueueSet {
  prAuthor: Queue;
  ciGate: Queue;
  audit: Queue;
  learning: Queue;
  connection: IORedis;
}

// =============================================================================
// Setup function
// =============================================================================

/**
 * Create BullMQ queues and workers for all 4 job pipelines.
 *
 * - Creates a shared IORedis connection
 * - Creates 4 Queue instances (for enqueuing from webhook routes)
 * - Creates 4 Worker instances (for processing jobs)
 * - Workers receive the SharedContext via closure
 * - Returns the queues for use in the webhook router
 */
export function setupQueues(
  ctx: SharedContext,
  redisConfig: AppConfig["database"]["redis"],
): QueueSet {
  const connection = new IORedis(redisConfig.url, {
    maxRetriesPerRequest: null, // Required by BullMQ
    enableReadyCheck: false,
  });

  // BullMQ bundles its own ioredis which may differ from the top-level one.
  // Cast to ConnectionOptions to avoid version mismatch type errors.
  const conn = connection as unknown as ConnectionOptions;
  const prefix = redisConfig.key_prefix;

  // ---------------------------------------------------------------------------
  // Queues (for enqueuing)
  // ---------------------------------------------------------------------------

  const prAuthor = new Queue(QUEUE_NAMES.PR_AUTHOR, {
    connection: conn,
    prefix,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  const ciGate = new Queue(QUEUE_NAMES.CI_GATE, {
    connection: conn,
    prefix,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  const audit = new Queue(QUEUE_NAMES.AUDIT, {
    connection: conn,
    prefix,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  const learning = new Queue(QUEUE_NAMES.LEARNING, {
    connection: conn,
    prefix,
    defaultJobOptions: {
      ...DEFAULT_JOB_OPTIONS,
      // Learning jobs are low priority — fewer retries
      attempts: 2,
    },
  });

  // ---------------------------------------------------------------------------
  // Workers (for processing)
  // ---------------------------------------------------------------------------

  const prAuthorWorker = new Worker(
    QUEUE_NAMES.PR_AUTHOR,
    async (job: Job) => {
      const { handlePRAuthorJob } = await import("./workers/pr-author.worker.js");
      await handlePRAuthorJob(job as Job<PRAuthorJobData>, ctx);
    },
    { connection: conn, prefix, concurrency: CONCURRENCY[QUEUE_NAMES.PR_AUTHOR] },
  );

  const ciGateWorker = new Worker(
    QUEUE_NAMES.CI_GATE,
    async (job: Job) => {
      const { handleCIGateJob } = await import("./workers/ci-gate.worker.js");
      await handleCIGateJob(job as Job<CIGateJobData>, ctx);
    },
    { connection: conn, prefix, concurrency: CONCURRENCY[QUEUE_NAMES.CI_GATE] },
  );

  const auditWorker = new Worker(
    QUEUE_NAMES.AUDIT,
    async (job: Job) => {
      const { handleAuditJob } = await import("./workers/audit.worker.js");
      await handleAuditJob(job as Job<AuditJobData>, ctx);
    },
    { connection: conn, prefix, concurrency: CONCURRENCY[QUEUE_NAMES.AUDIT] },
  );

  const learningWorker = new Worker(
    QUEUE_NAMES.LEARNING,
    async (job: Job) => {
      const { handleLearningJob } = await import("./workers/learning.worker.js");
      await handleLearningJob(job as Job<LearningJobData>, ctx);
    },
    { connection: conn, prefix, concurrency: CONCURRENCY[QUEUE_NAMES.LEARNING] },
  );

  // ---------------------------------------------------------------------------
  // Error handling — log failures, don't crash the process
  // ---------------------------------------------------------------------------

  const workers = [
    { name: QUEUE_NAMES.PR_AUTHOR, worker: prAuthorWorker },
    { name: QUEUE_NAMES.CI_GATE, worker: ciGateWorker },
    { name: QUEUE_NAMES.AUDIT, worker: auditWorker },
    { name: QUEUE_NAMES.LEARNING, worker: learningWorker },
  ];

  for (const { name, worker } of workers) {
    worker.on("completed", (job) => {
      ctx.logger.debug(
        { queue: name, jobId: job.id },
        "Job completed",
      );
    });

    worker.on("failed", (job, err) => {
      ctx.logger.error(
        {
          queue: name,
          jobId: job?.id,
          attempt: job?.attemptsMade,
          err,
        },
        "Job failed",
      );
    });

    worker.on("error", (err) => {
      ctx.logger.error({ queue: name, err }, "Worker error");
    });
  }

  ctx.logger.info(
    {
      queues: Object.values(QUEUE_NAMES),
      concurrency: CONCURRENCY,
    },
    "BullMQ queues and workers initialized",
  );

  return { prAuthor, ciGate, audit, learning, connection };
}
