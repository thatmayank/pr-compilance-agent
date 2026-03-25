import type { Pool, RowDataPacket } from "mysql2/promise";

export interface ReviewPatternRow {
  id: number;
  pattern_type: string;
  language: string | null;
  framework: string | null;
  repo_slug: string | null;
  author: string | null;
  description: string;
  example_comment: string | null;
  suggested_check: string | null;
  frequency: number;
  last_seen: Date | null;
  created_at: Date;
  is_active: boolean;
}

export interface UpsertPatternData {
  pattern_type: string;
  language?: string;
  framework?: string;
  repo_slug?: string;
  author?: string;
  description: string;
  example_comment?: string;
  suggested_check?: string;
}

export class ReviewPatternsRepo {
  constructor(private readonly db: Pool) {}

  /**
   * Insert a new pattern or increment frequency if a matching pattern exists.
   * Matching is on (pattern_type, language, repo_slug, description).
   */
  async upsertPattern(data: UpsertPatternData): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO review_patterns
          (pattern_type, language, framework, repo_slug, author,
           description, example_comment, suggested_check,
           frequency, last_seen, created_at, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), NOW(), TRUE)
         ON DUPLICATE KEY UPDATE
           frequency = frequency + 1,
           last_seen = NOW(),
           example_comment = COALESCE(VALUES(example_comment), example_comment),
           suggested_check = COALESCE(VALUES(suggested_check), suggested_check)`,
        [
          data.pattern_type,
          data.language ?? null,
          data.framework ?? null,
          data.repo_slug ?? null,
          data.author ?? null,
          data.description,
          data.example_comment ?? null,
          data.suggested_check ?? null,
        ],
      );
    } catch (err) {
      throw new Error(
        `Failed to upsert review pattern: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Get active patterns for a language, above a minimum frequency threshold.
   * Used to inject learned rules into future prompts.
   */
  async getActivePatterns(
    language: string,
    minFrequency: number,
  ): Promise<ReviewPatternRow[]> {
    try {
      const [rows] = await this.db.query<RowDataPacket[]>(
        `SELECT * FROM review_patterns
         WHERE (language = ? OR language IS NULL)
           AND is_active = TRUE
           AND frequency >= ?
         ORDER BY frequency DESC
         LIMIT 20`,
        [language, minFrequency],
      );
      return rows as ReviewPatternRow[];
    } catch (err) {
      throw new Error(
        `Failed to get active patterns for ${language}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Get patterns associated with a specific author across given languages.
   * Includes global patterns (author IS NULL) alongside author-specific ones.
   */
  async getAuthorPatterns(
    author: string,
    languages: string[],
  ): Promise<ReviewPatternRow[]> {
    if (languages.length === 0) return [];

    try {
      const placeholders = languages.map(() => "?").join(", ");
      const [rows] = await this.db.query<RowDataPacket[]>(
        `SELECT * FROM review_patterns
         WHERE (author = ? OR author IS NULL)
           AND (language IN (${placeholders}) OR language IS NULL)
           AND is_active = TRUE
           AND frequency >= 1
         ORDER BY frequency DESC
         LIMIT 10`,
        [author, ...languages],
      );
      return rows as ReviewPatternRow[];
    } catch (err) {
      throw new Error(
        `Failed to get author patterns for ${author}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
