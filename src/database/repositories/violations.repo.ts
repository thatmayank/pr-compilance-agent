import type { Pool, RowDataPacket } from "mysql2/promise";

export interface ViolationRow {
  id: number;
  pr_record_id: number | null;
  violation_type: string;
  description: string | null;
  severity: "info" | "warning" | "error" | "critical";
  was_resolved: boolean;
  resolved_by: string | null;
  resolved_at: Date | null;
  created_at: Date;
}

export interface ViolationSummary {
  violation_type: string;
  count: number;
  unresolved_count: number;
}

export interface DateRange {
  from: Date;
  to: Date;
}

export class ViolationsRepo {
  constructor(private readonly db: Pool) {}

  /**
   * Create a compliance violation record linked to a PR.
   */
  async createViolation(
    prRecordId: number | null,
    type: string,
    description: string,
    severity: "info" | "warning" | "error" | "critical",
  ): Promise<number> {
    try {
      const [result] = await this.db.query(
        `INSERT INTO compliance_violations
          (pr_record_id, violation_type, description, severity, created_at)
         VALUES (?, ?, ?, ?, NOW())`,
        [prRecordId, type, description, severity],
      );
      return (result as { insertId: number }).insertId;
    } catch (err) {
      throw new Error(
        `Failed to create violation: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Get a summary of violations grouped by type within a date range.
   * Used for weekly compliance reports.
   */
  async getViolationSummary(
    dateRange: DateRange,
  ): Promise<ViolationSummary[]> {
    try {
      const [rows] = await this.db.query<RowDataPacket[]>(
        `SELECT
           violation_type,
           COUNT(*) AS count,
           SUM(CASE WHEN was_resolved = FALSE THEN 1 ELSE 0 END) AS unresolved_count
         FROM compliance_violations
         WHERE created_at >= ? AND created_at <= ?
         GROUP BY violation_type
         ORDER BY count DESC`,
        [dateRange.from, dateRange.to],
      );

      return (rows as Array<Record<string, unknown>>).map((r) => ({
        violation_type: r.violation_type as string,
        count: Number(r.count),
        unresolved_count: Number(r.unresolved_count),
      }));
    } catch (err) {
      throw new Error(
        `Failed to get violation summary: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
