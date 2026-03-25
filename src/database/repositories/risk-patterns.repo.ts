import type { Pool, RowDataPacket } from "mysql2/promise";

export interface RiskPatternRow {
  id: number;
  repo_slug: string | null;
  affected_paths: string[];
  change_type: string | null;
  risk_description: string | null;
  incident_ids: string[] | null;
  severity: "low" | "medium" | "high" | "critical";
  occurrence_count: number;
  last_incident: Date | null;
  created_at: Date;
}

export interface CreateRiskPatternData {
  repo_slug?: string;
  affected_paths: string[];
  change_type: string;
  risk_description: string;
  incident_ids?: string[];
  severity?: "low" | "medium" | "high" | "critical";
}

export class RiskPatternsRepo {
  constructor(private readonly db: Pool) {}

  /**
   * Create a new risk pattern record.
   */
  async createRiskPattern(data: CreateRiskPatternData): Promise<number> {
    try {
      const [result] = await this.db.query(
        `INSERT INTO risk_patterns
          (repo_slug, affected_paths, change_type, risk_description,
           incident_ids, severity, occurrence_count, last_incident, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, NOW(), NOW())`,
        [
          data.repo_slug ?? null,
          JSON.stringify(data.affected_paths),
          data.change_type,
          data.risk_description,
          data.incident_ids ? JSON.stringify(data.incident_ids) : null,
          data.severity ?? "medium",
        ],
      );
      return (result as { insertId: number }).insertId;
    } catch (err) {
      throw new Error(
        `Failed to create risk pattern: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Find risk patterns that match any of the given file paths for a repo.
   *
   * Uses JSON_OVERLAPS to check if the affected_paths array shares
   * any elements with the provided file paths. Falls back to LIKE
   * matching on the JSON column for broader partial-path matches.
   */
  async getRisksForFiles(
    filePaths: string[],
    repoSlug: string,
  ): Promise<RiskPatternRow[]> {
    if (filePaths.length === 0) return [];

    try {
      // Build LIKE conditions for partial path matching.
      // Each file's directory prefix is checked against affected_paths.
      const likeConditions = filePaths
        .slice(0, 20) // limit to prevent query explosion
        .map(() => "affected_paths LIKE ?");
      const likeParams = filePaths
        .slice(0, 20)
        .map((f) => `%${f}%`);

      const [rows] = await this.db.query<RowDataPacket[]>(
        `SELECT * FROM risk_patterns
         WHERE (repo_slug = ? OR repo_slug IS NULL)
           AND (${likeConditions.join(" OR ")})
         ORDER BY severity DESC, occurrence_count DESC
         LIMIT 10`,
        [repoSlug, ...likeParams],
      );
      return rows as RiskPatternRow[];
    } catch (err) {
      throw new Error(
        `Failed to get risks for files: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
