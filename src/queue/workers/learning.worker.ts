import type { Job } from "bullmq";
import type { SharedContext, BitbucketPR } from "../../types.js";
import type { LearningJobData } from "../jobs.js";
import { ingestPROutcome, extractReviewPatterns } from "../../learning/ingestion.js";

/**
 * Process Learning jobs:
 * - ingest_pr: Capture merged PR outcome + extract review patterns
 * - ingest_closed_pr: Mark PR as closed in MySQL
 */
export async function handleLearningJob(
  job: Job<LearningJobData>,
  ctx: SharedContext,
): Promise<void> {
  const { action, pr, repo } = job.data;

  // Gate: skip everything if learning is disabled
  if (!ctx.config.learning.enabled) {
    await job.log("Learning disabled — skipping");
    return;
  }

  if (action === "ingest_pr") {
    await handleIngestPR(job, ctx);
  } else if (action === "ingest_closed_pr") {
    await handleIngestClosedPR(job, ctx);
  } else {
    await job.log(`Unknown learning action: ${action}`);
  }
}

// =============================================================================
// ingest_pr — Merged PR: capture outcome and extract patterns
// =============================================================================

async function handleIngestPR(
  job: Job<LearningJobData>,
  ctx: SharedContext,
): Promise<void> {
  const { pr, repo } = job.data;

  await job.log(`Ingesting PR #${pr.id} outcome for learning`);

  // Cast the webhook PR shape to BitbucketPR (they share the same structure)
  const bitbucketPR = pr as unknown as BitbucketPR;

  // Step 1: Ingest the PR outcome (final state, description diff, ES index)
  try {
    await ingestPROutcome(ctx, bitbucketPR, repo);
    await job.log("PR outcome ingested");
  } catch (err) {
    await job.log(
      `PR outcome ingestion failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    // Don't return — still try pattern extraction
  }

  // Step 2: Extract review patterns from reviewer comments
  try {
    await extractReviewPatterns(ctx, bitbucketPR, repo);
    await job.log("Review pattern extraction complete");
  } catch (err) {
    await job.log(
      `Review pattern extraction failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  await job.log(`Learning ingestion complete for PR #${pr.id}`);
}

// =============================================================================
// ingest_closed_pr — Closed without merge: just mark closed_at
// =============================================================================

async function handleIngestClosedPR(
  job: Job<LearningJobData>,
  ctx: SharedContext,
): Promise<void> {
  const { pr, repo } = job.data;

  await job.log(`Marking PR #${pr.id} as closed`);

  try {
    await ctx.db.query(
      `UPDATE pr_records SET closed_at = NOW() WHERE repo_slug = ? AND pr_id = ?`,
      [repo.slug, pr.id],
    );
    await job.log("PR marked as closed in database");
  } catch (err) {
    await job.log(
      `Failed to mark PR as closed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
