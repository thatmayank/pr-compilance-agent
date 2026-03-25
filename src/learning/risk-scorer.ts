import type { SharedContext } from "../types.js";
import { RiskPatternsRepo } from "../database/repositories/risk-patterns.repo.js";
import { PRRecordsRepo } from "../database/repositories/pr-records.repo.js";

/** Severity → weight mapping for risk scoring. */
const SEVERITY_WEIGHTS: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Score the risk of a set of changed files based on historical risk patterns.
 *
 * Returns a numeric score from 0 to 10:
 *   0    = no known risk patterns match
 *   1-3  = low risk (a few minor past incidents)
 *   4-6  = medium risk (moderate history)
 *   7-10 = high risk (critical patterns or frequent incidents)
 *
 * The score is used to decide whether to use the deep analysis Claude model.
 */
export async function scoreRisk(
  ctx: SharedContext,
  files: string[],
  repo: string,
): Promise<number> {
  if (files.length === 0) return 0;

  const riskRepo = new RiskPatternsRepo(ctx.db);

  let patterns;
  try {
    patterns = await riskRepo.getRisksForFiles(files, repo);
  } catch (err) {
    ctx.logger.warn({ err }, "Risk pattern query failed, returning score 0");
    return 0;
  }

  if (patterns.length === 0) return 0;

  // Compute weighted score from severity and occurrence count
  let rawScore = 0;
  for (const pattern of patterns) {
    const weight = SEVERITY_WEIGHTS[pattern.severity] ?? 1;
    // Each occurrence adds to the score, diminishing returns via log
    rawScore += weight * (1 + Math.log(pattern.occurrence_count));
  }

  // Normalize to 0-10 range (cap at 10)
  return Math.min(10, Math.round(rawScore));
}

/**
 * Create a new risk pattern from a post-deploy incident.
 *
 * Links the incident to the PR that caused it, and stores the affected
 * file paths for future matching.
 */
export async function createRiskFromIncident(
  ctx: SharedContext,
  prId: number,
  incidentId: string,
  description: string,
): Promise<void> {
  const { db, logger } = ctx;

  // Look up the PR to get affected files and repo
  const prRecords = new PRRecordsRepo(db);
  const riskRepo = new RiskPatternsRepo(db);

  try {
    // Find the pr_record by searching across repos
    // (We don't have repo_slug here, so query by pr_id across all)
    const [rows] = await db.query(
      `SELECT repo_slug, files_changed FROM pr_records WHERE pr_id = ? ORDER BY created_at DESC LIMIT 1`,
      [prId],
    );

    const record = (rows as Array<{ repo_slug: string; files_changed: string | string[] }>)[0];
    if (!record) {
      logger.warn({ prId }, "PR record not found for incident linkage");
      return;
    }

    const files =
      typeof record.files_changed === "string"
        ? (JSON.parse(record.files_changed) as string[])
        : record.files_changed ?? [];

    await riskRepo.createRiskPattern({
      repo_slug: record.repo_slug,
      affected_paths: files,
      change_type: "incident",
      risk_description: description,
      incident_ids: [incidentId],
      severity: "high",
    });

    // Mark the PR as linked to an incident
    await db.query(
      `UPDATE pr_records SET incident_id = ? WHERE pr_id = ? AND repo_slug = ?`,
      [incidentId, prId, record.repo_slug],
    );

    logger.info(
      { prId, incidentId, fileCount: files.length },
      "Risk pattern created from incident",
    );
  } catch (err) {
    logger.error(
      { err, prId, incidentId },
      "Failed to create risk pattern from incident",
    );
  }
}
