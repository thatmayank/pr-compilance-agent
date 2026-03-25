import type { RowDataPacket } from "mysql2/promise";
import type { SharedContext, LearningContext } from "../types.js";
import { ESSearchHelpers } from "../elasticsearch/search.js";

/**
 * Fetch relevant learning context for a PR from Elasticsearch and MySQL.
 *
 * Used at prompt time to inject historical context into Claude's system
 * prompt. Each query is independent and wrapped in try/catch — if one
 * source fails, the others still contribute.
 */
export async function getRelevantContext(
  ctx: SharedContext,
  params: {
    files: string[];
    author: string;
    languages: string[];
    repo: string;
  },
): Promise<LearningContext> {
  const { files, author, languages, repo } = params;
  const { es, db, config, logger } = ctx;
  const esHelpers = new ESSearchHelpers(
    es,
    config.database.elasticsearch,
    logger,
  );

  // -------------------------------------------------------------------------
  // 1. Find similar past PRs by file path + language (ES)
  // -------------------------------------------------------------------------

  let similarPRs: unknown[] = [];
  try {
    similarPRs = await esHelpers.searchSimilarPRs(
      files,
      languages,
      repo,
      config.learning.similar_pr_limit,
      config.learning.similarity_window_days,
    );
  } catch (err) {
    logger.warn(
      { err },
      "ES similar PR search failed, continuing without",
    );
  }

  // -------------------------------------------------------------------------
  // 2. Get review feedback patterns for this author (MySQL)
  // -------------------------------------------------------------------------

  let authorPatterns: unknown[] = [];
  try {
    if (languages.length > 0) {
      const placeholders = languages.map(() => "?").join(", ");
      const [rows] = await db.query<RowDataPacket[]>(
        `SELECT pattern_type, description, suggested_check, frequency, last_seen
         FROM review_patterns
         WHERE (author = ? OR author IS NULL)
           AND (language IN (${placeholders}) OR language IS NULL)
           AND is_active = TRUE
           AND frequency >= ?
         ORDER BY frequency DESC
         LIMIT 10`,
        [author, ...languages, config.learning.pattern_threshold],
      );
      authorPatterns = rows;
    }
  } catch (err) {
    logger.warn(
      { err },
      "DB author pattern query failed, continuing without",
    );
  }

  // -------------------------------------------------------------------------
  // 3. Get architectural decisions for changed paths (ES)
  // -------------------------------------------------------------------------

  let decisions: unknown[] = [];
  try {
    decisions = await esHelpers.searchDecisions(files);
  } catch (err) {
    logger.warn(
      { err },
      "ES decisions search failed, continuing without",
    );
  }

  // -------------------------------------------------------------------------
  // 4. Get risk patterns for changed files (ES)
  // -------------------------------------------------------------------------

  let risks: unknown[] = [];
  try {
    risks = await esHelpers.searchRiskPatterns(files, repo);
  } catch (err) {
    logger.warn(
      { err },
      "ES risk pattern search failed, continuing without",
    );
  }

  return { similarPRs, authorPatterns, decisions, risks };
}
