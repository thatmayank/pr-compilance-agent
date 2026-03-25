import type { SharedContext, BitbucketPR } from "../types.js";
import type { WebhookRepo } from "../queue/jobs.js";
import { detectLanguages } from "../handlers/shared/language-detector.js";
import { computeDescriptionDiff } from "./description-learner.js";
import { extractPatternsFromComments } from "./pattern-extractor.js";
import { PRRecordsRepo } from "../database/repositories/pr-records.repo.js";
import { ReviewPatternsRepo } from "../database/repositories/review-patterns.repo.js";
import { ESSearchHelpers, type PRDocument } from "../elasticsearch/search.js";

// =============================================================================
// Ingest PR outcome — store final state for learning
// =============================================================================

/**
 * Called after a PR is merged. Captures the final state, computes the
 * description edit diff, and indexes in Elasticsearch for future RAG.
 */
export async function ingestPROutcome(
  ctx: SharedContext,
  pr: BitbucketPR,
  repo: WebhookRepo,
): Promise<void> {
  const { bitbucket, db, config, logger } = ctx;
  const repoFullName = repo.full_name;

  // -------------------------------------------------------------------------
  // 1. Fetch the final PR state from Bitbucket
  // -------------------------------------------------------------------------

  let fullPR: BitbucketPR;
  try {
    fullPR = await bitbucket.getPR(repoFullName, pr.id);
  } catch (err) {
    logger.warn(
      { err, prId: pr.id },
      "Could not fetch final PR state for learning",
    );
    return;
  }

  // -------------------------------------------------------------------------
  // 2. Get stored auto-generated description from MySQL
  // -------------------------------------------------------------------------

  const prRecords = new PRRecordsRepo(db);
  let existing;
  try {
    existing = await prRecords.getPR(repo.slug, pr.id);
  } catch {
    // No existing record — that's okay, we'll create one
  }

  // -------------------------------------------------------------------------
  // 3. Compute description edit diff (what humans changed)
  // -------------------------------------------------------------------------

  let descEditDiff: string | null = null;
  if (
    config.learning.track_description_edits &&
    existing?.auto_description &&
    fullPR.description !== existing.auto_description
  ) {
    descEditDiff = computeDescriptionDiff(
      existing.auto_description,
      fullPR.description,
    );
  }

  // -------------------------------------------------------------------------
  // 4. Detect languages from the diff
  // -------------------------------------------------------------------------

  let languages: string[] = [];
  let changedFiles: string[] = [];
  try {
    const diff = await bitbucket.getDiff(repoFullName, pr.id);
    languages = detectLanguages(diff.files);
    changedFiles = diff.files.map((f) => f.path);
  } catch (err) {
    logger.warn(
      { err, prId: pr.id },
      "Could not fetch diff for learning — using stored data",
    );
    // Fall back to stored data if available
    if (existing?.languages) {
      languages =
        typeof existing.languages === "string"
          ? JSON.parse(existing.languages)
          : existing.languages;
    }
    if (existing?.files_changed) {
      changedFiles =
        typeof existing.files_changed === "string"
          ? JSON.parse(existing.files_changed)
          : existing.files_changed;
    }
  }

  // -------------------------------------------------------------------------
  // 5. Upsert MySQL pr_records with final data
  // -------------------------------------------------------------------------

  const ticketKey = extractTicketKey(fullPR.source.branch.name);

  try {
    await prRecords.upsertPR({
      repo_slug: repo.slug,
      workspace: repo.workspace?.slug ?? "",
      pr_id: pr.id,
      branch_name: fullPR.source.branch.name,
      jira_ticket_key: ticketKey ?? undefined,
      author: fullPR.author.display_name,
      languages,
      files_changed: changedFiles,
      final_title: fullPR.title,
      final_description: fullPR.description,
      description_edit_diff: descEditDiff ?? undefined,
    });
  } catch (err) {
    logger.warn({ err, prId: pr.id }, "Failed to upsert PR record for learning");
  }

  // -------------------------------------------------------------------------
  // 6. Index in Elasticsearch for future RAG retrieval
  // -------------------------------------------------------------------------

  try {
    const esHelpers = new ESSearchHelpers(
      ctx.es,
      config.database.elasticsearch,
      logger,
    );

    const packages = [
      ...new Set(
        changedFiles.map((f) => f.split("/").slice(0, -1).join("/")),
      ),
    ].filter(Boolean);

    const doc: PRDocument = {
      repo_slug: repo.slug,
      author: fullPR.author.display_name,
      languages,
      files_changed: changedFiles,
      packages,
      title: fullPR.title,
      description: fullPR.description,
      compliance_status: existing?.compliance_status ?? "pass",
      merged_at: new Date().toISOString(),
      was_reverted: false,
    };

    await esHelpers.indexPR(`${repo.slug}-${pr.id}`, doc);
  } catch (err) {
    logger.warn({ err, prId: pr.id }, "ES indexing failed for PR");
  }

  logger.info({ prId: pr.id, repo: repo.slug }, "PR outcome ingested");
}

// =============================================================================
// Extract review patterns — learn from reviewer comments
// =============================================================================

/**
 * Analyze reviewer comments on a merged PR to extract recurring
 * feedback patterns. Stores them in MySQL for injection into future prompts.
 */
export async function extractReviewPatterns(
  ctx: SharedContext,
  pr: BitbucketPR,
  repo: WebhookRepo,
): Promise<void> {
  const { bitbucket, logger } = ctx;
  const repoFullName = repo.full_name;

  // -------------------------------------------------------------------------
  // 1. Fetch PR comments
  // -------------------------------------------------------------------------

  let comments;
  try {
    comments = await bitbucket.getPRComments(repoFullName, pr.id);
  } catch (err) {
    logger.warn(
      { err, prId: pr.id },
      "Could not fetch PR comments for pattern extraction",
    );
    return;
  }

  // -------------------------------------------------------------------------
  // 2. Filter to human reviewer comments (exclude bots, exclude PR author)
  // -------------------------------------------------------------------------

  const reviewerComments = comments.filter(
    (c) =>
      c.user.account_id !== pr.author.account_id &&
      !c.user.display_name.toLowerCase().includes("bot") &&
      !c.user.display_name.toLowerCase().includes("compliance"),
  );

  if (reviewerComments.length === 0) {
    logger.debug({ prId: pr.id }, "No reviewer comments — skipping pattern extraction");
    return;
  }

  // -------------------------------------------------------------------------
  // 3. Call Claude to extract patterns
  // -------------------------------------------------------------------------

  const commentTexts = reviewerComments.map((c) => c.content.raw);
  const patterns = await extractPatternsFromComments(ctx, commentTexts);

  if (patterns.length === 0) {
    logger.debug({ prId: pr.id }, "No actionable patterns extracted");
    return;
  }

  // -------------------------------------------------------------------------
  // 4. Upsert each pattern in review_patterns table
  // -------------------------------------------------------------------------

  const patternsRepo = new ReviewPatternsRepo(ctx.db);
  let stored = 0;

  for (const pattern of patterns) {
    try {
      await patternsRepo.upsertPattern({
        pattern_type: pattern.type,
        language: pattern.language ?? undefined,
        repo_slug: repo.slug,
        description: pattern.description,
        suggested_check: pattern.suggested_check,
        example_comment: commentTexts[0]?.slice(0, 500),
      });
      stored++;
    } catch (err) {
      logger.warn(
        { err, pattern: pattern.description },
        "Failed to upsert review pattern",
      );
    }
  }

  logger.info(
    { prId: pr.id, extracted: patterns.length, stored },
    "Review patterns extracted and stored",
  );
}

// =============================================================================
// Helpers
// =============================================================================

function extractTicketKey(branch: string): string | null {
  const match = branch.match(/([A-Z]+-\d+)/);
  return match ? match[1] : null;
}
