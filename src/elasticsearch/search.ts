import type { Client } from "@elastic/elasticsearch";
import type { Logger } from "pino";
import type { AppConfig } from "../types.js";

// =============================================================================
// Document types for indexing
// =============================================================================

export interface PRDocument {
  repo_slug: string;
  author: string;
  languages: string[];
  files_changed: string[];
  packages: string[];
  title: string;
  description: string;
  compliance_status: string;
  merged_at: string;
  was_reverted: boolean;
}

export interface DecisionDocument {
  decision: string;
  context: string;
  affected_paths: string[];
  source_pr_id: string;
  repo_slug: string;
  created_at: string;
}

export interface RiskDocument {
  repo_slug: string;
  affected_files: string[];
  change_type: string;
  risk_description: string;
  severity: string;
  incident_ids: string[];
  occurrence_count: number;
  created_at: string;
}

// =============================================================================
// Search helpers
// =============================================================================

export class ESSearchHelpers {
  private readonly client: Client;
  private readonly indices: AppConfig["database"]["elasticsearch"]["indices"];
  private readonly logger: Logger;

  constructor(
    client: Client,
    config: AppConfig["database"]["elasticsearch"],
    logger: Logger,
  ) {
    this.client = client;
    this.indices = config.indices;
    this.logger = logger.child({ component: "es-search" });
  }

  /**
   * Find similar past PRs by file paths, languages, and repo.
   * Used for RAG context injection into agent prompts.
   */
  async searchSimilarPRs(
    files: string[],
    languages: string[],
    repo: string,
    limit: number,
    windowDays = 90,
  ): Promise<PRDocument[]> {
    try {
      const result = await this.client.search<PRDocument>({
        index: this.indices.pr_search,
        query: {
          bool: {
            should: [
              { terms: { files_changed: files.slice(0, 20) } },
              { term: { repo_slug: repo } },
              { terms: { languages } },
            ],
            filter: [
              {
                range: {
                  merged_at: { gte: `now-${windowDays}d` },
                },
              },
            ],
          },
        },
        size: limit,
        sort: [{ _score: { order: "desc" } }, { merged_at: { order: "desc" } }],
        _source: [
          "title",
          "description",
          "repo_slug",
          "languages",
          "compliance_status",
        ],
      });

      return extractHits<PRDocument>(result.hits?.hits);
    } catch (err) {
      this.logger.warn({ err }, "Similar PR search failed");
      return [];
    }
  }

  /**
   * Find architectural decisions relevant to the given file paths.
   * Matches against affected_paths using directory-level wildcards.
   */
  async searchDecisions(filePaths: string[]): Promise<DecisionDocument[]> {
    if (filePaths.length === 0) return [];

    try {
      // Extract directory prefixes for broader matching
      const dirPrefixes = [
        ...new Set(
          filePaths
            .slice(0, 10)
            .map((f) => f.split("/").slice(0, -1).join("/")),
        ),
      ].filter(Boolean);

      if (dirPrefixes.length === 0) return [];

      const result = await this.client.search<DecisionDocument>({
        index: this.indices.decisions,
        query: {
          bool: {
            should: dirPrefixes.map((prefix) => ({
              wildcard: { affected_paths: { value: `*${prefix}*` } },
            })),
          },
        },
        size: 5,
        _source: [
          "decision",
          "context",
          "affected_paths",
          "source_pr_id",
        ],
      });

      return extractHits<DecisionDocument>(result.hits?.hits);
    } catch (err) {
      this.logger.warn({ err }, "Decision search failed");
      return [];
    }
  }

  /**
   * Find risk patterns associated with the given files and repo.
   */
  async searchRiskPatterns(
    files: string[],
    repo: string,
  ): Promise<RiskDocument[]> {
    if (files.length === 0) return [];

    try {
      const result = await this.client.search<RiskDocument>({
        index: this.indices.risk_patterns,
        query: {
          bool: {
            should: [
              { terms: { affected_files: files.slice(0, 20) } },
              { term: { repo_slug: repo } },
            ],
          },
        },
        size: 5,
        _source: [
          "change_type",
          "risk_description",
          "severity",
          "incident_ids",
          "occurrence_count",
        ],
      });

      return extractHits<RiskDocument>(result.hits?.hits);
    } catch (err) {
      this.logger.warn({ err }, "Risk pattern search failed");
      return [];
    }
  }

  // ===========================================================================
  // Indexing helpers
  // ===========================================================================

  /**
   * Index a PR document for future RAG retrieval.
   * Uses repo_slug + pr_id as the document ID for idempotent upserts.
   */
  async indexPR(id: string, data: PRDocument): Promise<void> {
    try {
      await this.client.index({
        index: this.indices.pr_search,
        id,
        document: data,
      });
      this.logger.debug({ id }, "Indexed PR document");
    } catch (err) {
      this.logger.warn({ err, id }, "Failed to index PR document");
    }
  }

  /**
   * Index an architectural decision extracted from a PR discussion.
   */
  async indexDecision(id: string, data: DecisionDocument): Promise<void> {
    try {
      await this.client.index({
        index: this.indices.decisions,
        id,
        document: data,
      });
      this.logger.debug({ id }, "Indexed decision document");
    } catch (err) {
      this.logger.warn({ err, id }, "Failed to index decision document");
    }
  }

  /**
   * Index a risk pattern for future matching.
   */
  async indexRiskPattern(id: string, data: RiskDocument): Promise<void> {
    try {
      await this.client.index({
        index: this.indices.risk_patterns,
        id,
        document: data,
      });
      this.logger.debug({ id }, "Indexed risk pattern document");
    } catch (err) {
      this.logger.warn({ err, id }, "Failed to index risk pattern");
    }
  }
}

/**
 * Extract source documents from ES search hits.
 */
function extractHits<T>(
  hits: Array<{ _source?: T }> | undefined,
): T[] {
  if (!hits) return [];
  return hits
    .map((h) => h._source)
    .filter((s): s is T => s !== undefined);
}
